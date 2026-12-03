import test from 'node:test';
import assert from 'node:assert/strict';
import { load, search } from '../dataviewer/clients/nomad-electronic.mjs';

const ENTRY = 'kAarJxUt4bGajfLZFyqEPnxRK59_';
const jsonResponse = (body, status = 200, headers = {}) => new Response(JSON.stringify(
  body?.data?.archive ? graphResponse(body) : body,
), {
  status, headers: { 'content-type': 'application/json', ...headers },
});

function initialArchive({ pointer = '#/run/0/calculation/0/band_structure_electronic/0/segment/0', entryId = ENTRY, programName = 'VASP' } = {}) {
  return {
    entry_id: entryId,
    data: { entry_id: entryId, archive: {
      metadata: { entry_id: entryId, upload_id: 'upload-local-fixture', mainfile: 'Si/vasprun.xml', license: 'CC BY 4.0' },
      results: {
        material: { chemical_formula_descriptive: 'Si2', chemical_formula_reduced: 'Si', chemical_formula_hill: 'Si2' },
        method: { simulation: { program_name: programName } },
        properties: {
          structures: { structure_original: {
            dimension_types: [1, 1, 1], lattice_vectors: [[1e-10, 0, 0], [0, 2e-10, 0], [0, 0, 3e-10]],
            cartesian_site_positions: [[0, 0, 0], [5e-11, 1e-10, 1.5e-10]], species_at_sites: ['silicon', 'silicon'],
            species: [{ name: 'silicon', chemical_symbols: ['Si'], concentration: [1] }],
          } },
          electronic: {
            band_structure_electronic: [{ segment: [pointer], energy_fermi: 1.602176634e-19 }],
            dos_electronic: [{ energies: '#/run/0/calculation/0/dos_electronic/0/energies', total: ['#/run/0/calculation/0/dos_electronic/0/total/0'], energy_fermi: 1.602176634e-19 }],
          },
        },
      },
    } },
  };
}

function graphResponse(archiveResponse, entryKey = archiveResponse?.entry_id ?? ENTRY, uploadId = 'upload-local-fixture') {
  const archive = archiveResponse?.data?.archive ?? archiveResponse;
  return { entries: { [entryKey]: { archive: {
    ...archive,
    metadata: { entry_id: entryKey, upload_id: uploadId, ...archive?.metadata },
  } } } };
}

function arrayArchive({ kpoints = [[0, 0, 0], [0.5, 0, 0]], energies = [[[1.602176634e-19, 3.204353268e-19], [3.204353268e-19, 4.806529902e-19]]], dosValues = [1e19, 2e19], systemRef = '#/run/0/system/0' } = {}) {
  return {
    entry_id: ENTRY,
    data: { entry_id: ENTRY, archive: { run: [{ calculation: [{
      system_ref: systemRef,
      band_structure_electronic: [{ segment: [{ kpoints, energies, endpoints_labels: ['Γ', 'X'] }] }],
      dos_electronic: [{ energies: [1.602176634e-19, 3.204353268e-19], total: [{ value: dosValues, value_integrated: [10, 20], normalization_factor: 0.5 }] }],
    }] }] } },
  };
}

function systemArchive({ labels = ['Si', 'Si'], positions = [[0, 0, 0], [5e-11, 1e-10, 1.5e-10]], lattice = [[1e-10, 0, 0], [0, 2e-10, 0], [0, 0, 3e-10]], periodic = [true, true, true], entryId = ENTRY } = {}) {
  return { entry_id: entryId, data: { entry_id: entryId, archive: { run: [{ system: [{ atoms: {
    labels, positions, lattice_vectors: lattice, periodic,
  } }] }] } } };
}

test('NOMAD search posts exact formula filters and reports only returned electronic capabilities', async () => {
  let request;
  const results = await search('Si2', { fetchImpl: async (url, init) => {
    request = { url, init, body: JSON.parse(init.body) };
    return jsonResponse({ data: [
      { entry_id: ENTRY, mainfile: 'Si/vasprun.xml', results: {
        material: { chemical_formula_hill: 'Si8', chemical_formula_reduced: 'Si' },
        method: { simulation: { program_name: 'VASP' } },
        properties: { available_properties: ['band_structure_electronic', 'dos_electronic'] },
      } },
      { entry_id: 'another_valid_entry_id123', results: {
        material: { chemical_formula_hill: 'Si2', chemical_formula_reduced: 'Si' },
        method: { simulation: { program_name: 'VASP' } },
        properties: { available_properties: ['dos_electronic'] },
      } },
      { entry_id: 'FHIaims_entry_abcdefghijkl', results: {
        material: { chemical_formula_hill: 'Si2', chemical_formula_reduced: 'Si' },
        method: { simulation: { program_name: 'FHI-aims' } },
        properties: { available_properties: ['band_structure_electronic', 'dos_electronic'] },
      } },
      { entry_id: 'ELK_entry_abcdefghijklmnop', results: {
        material: { chemical_formula_hill: 'Si2', chemical_formula_reduced: 'Si' },
        method: { simulation: { program_name: 'ELK' } },
        properties: { available_properties: ['band_structure_electronic', 'dos_electronic'] },
      } },
    ] });
  } });
  assert.equal(request.url, 'https://nomad-lab.eu/prod/v1/api/v1/entries/query');
  assert.equal(request.init.method, 'POST');
  assert.equal(request.init.credentials, 'omit');
  assert.equal(request.body.owner, 'public');
  assert.equal(request.body.query['results.material.chemical_formula_reduced'], 'Si');
  assert.deepEqual(request.body.query['quantities:all'], ['results.properties.electronic.band_structure_electronic', 'results.properties.electronic.dos_electronic']);
  assert.deepEqual(request.body.query['results.method.simulation.program_name:any'], ['VASP', 'FHI-aims']);
  assert.equal(results.length, 2);
  assert.deepEqual(results[0].metadata.electronicCapabilities, ['band_structure_electronic', 'dos_electronic']);
  assert.equal(results[1].metadata.programName, 'FHI-aims');
  assert.equal(results[0].metadata.reducedFormula, 'Si');
  assert.equal(results[0].license, 'Review entry metadata');
  assert.equal(results[0].metadata.phaseIdentity, undefined);
});

test('NOMAD rejects phase aliases clearly and does not search broad names', async () => {
  let calls = 0;
  const fetchImpl = async () => { calls++; return jsonResponse({ data: [] }); };
  assert.deepEqual(await search('silicon', { fetchImpl }), []);
  await assert.rejects(search('diamond', { fetchImpl }), /cannot verify phases; use C to search carbon composition/u);
  assert.equal(calls, 0);
});

test('NOMAD identifier lookup accepts only strict archive IDs and makes an exact public query', async () => {
  let body;
  const result = await search(ENTRY, { fetchImpl: async (_url, init) => {
    body = JSON.parse(init.body);
    return jsonResponse({ data: [{ entry_id: ENTRY, results: { method: { simulation: { program_name: 'VASP' } }, properties: { available_properties: ['band_structure_electronic', 'dos_electronic'] } } }] });
  } });
  assert.equal(body.query.entry_id, ENTRY);
  assert.equal(result[0].metadata.electronicCapabilities.length, 2);
  let called = false;
  assert.deepEqual(await search('Si/other', { fetchImpl: async () => { called = true; return jsonResponse({ data: [] }); } }), []);
  assert.equal(called, false);
});

test('NOMAD load retrieves only referenced arrays and converts geometry, energies and DOS units', async () => {
  const requests = [];
  const loaded = await load(ENTRY, { fetchImpl: async (url, init) => {
    const body = JSON.parse(init.body);
    requests.push({ url, body, init });
    return requests.length === 1 ? jsonResponse(graphResponse(initialArchive())) : requests.length === 2 ? jsonResponse(arrayArchive()) : jsonResponse(systemArchive());
  } });
  assert.equal(requests.length, 3);
  assert.equal(requests[0].url, 'https://nomad-lab.eu/prod/v1/api/v1/graph/query');
  assert.ok(requests[0].init.signal instanceof AbortSignal);
  const firstArchiveQuery = requests[0].body.entries[ENTRY].archive;
  assert.equal(requests[0].body.entries[ENTRY].archive.metadata.entry_id.m_request.directive, 'plain');
  assert.equal(requests[0].body.entries[ENTRY].archive.metadata.upload_id.m_request.directive, 'plain');
  assert.equal(firstArchiveQuery.results.properties.electronic.band_structure_electronic.segment.m_request.directive, 'plain');
  assert.equal(firstArchiveQuery.results.properties.electronic.dos_electronic.total.m_request.directive, 'plain');
  assert.deepEqual(Object.keys(requests[0].body.entries), [ENTRY], 'Graph discovery selects only the requested archive entry');
  assert.deepEqual(requests.slice(1).map(({ url }) => url), [
    'https://nomad-lab.eu/prod/v1/api/v1/graph/query',
    'https://nomad-lab.eu/prod/v1/api/v1/graph/query',
  ]);
  for (const request of requests.slice(1)) {
    assert.deepEqual(Object.keys(request.body.entries), [ENTRY], 'each Graph phase is bound to the exact entry');
    assert.equal(request.body.entries[ENTRY].archive.metadata.upload_id.m_request.directive, 'plain');
  }
  const arraysArchive = requests[1].body.entries[ENTRY].archive;
  assert.deepEqual(arraysArchive['run[0]']['calculation[0]']['band_structure_electronic[0]']['segment[0]'], {
    kpoints: { m_request: { directive: 'plain' } },
    energies: { m_request: { directive: 'plain' } },
    endpoints_labels: { m_request: { directive: 'plain' } },
  });
  assert.deepEqual(arraysArchive['run[0]']['calculation[0]'].system_ref, { m_request: { directive: 'plain' } });
  assert.deepEqual(requests[2].body.entries[ENTRY].archive['run[0]']['system[0]'].atoms,
    { labels: { m_request: { directive: 'plain' } }, positions: { m_request: { directive: 'plain' } }, lattice_vectors: { m_request: { directive: 'plain' } }, periodic: { m_request: { directive: 'plain' } } });
  assert.equal(loaded.license, 'CC BY 4.0');
  assert.equal(loaded.metadata.coordinateUnits, 'angstrom');
  assert.equal(loaded.metadata.sourceScope, 'VASP and FHI-aims simulation archives');
  assert.equal(loaded.metadata.electronicSpatialOverlay, false);
  assert.deepEqual(loaded.metadata.latticeVectors, [[1, 0, 0], [0, 2, 0], [0, 0, 3]]);
  assert.match(loaded.data, /Si 0\.500000 1\.000000 1\.500000/u);
  assert.equal(loaded.electronic.energyReference, 'Fermi level');
  assert.equal(loaded.electronic.kind, 'bands-dos');
  assert.equal(loaded.electronic.fermiEVAbsolute, 1);
  const convertedBands = loaded.electronic.bands[0].segments[0].energies;
  assert.equal(convertedBands.length, 2);
  assert.ok(Math.abs(convertedBands[1][1] - 2) < 1e-12);
  assert.deepEqual(loaded.electronic.bands[0].segments[0].labels, ['Γ', 'X']);
  assert.deepEqual(loaded.electronic.dos[0].energies, [0, 1]);
  assert.ok(Math.abs(loaded.electronic.dos[0].values[0] - 1.602176634) < 1e-12);
  assert.ok(Math.abs(loaded.electronic.dos[0].values[1] - 3.204353268) < 1e-12);
  assert.equal(loaded.electronic.dos[0].normalizationFactor, 0.5);
  assert.equal(loaded.electronic.dosNormalization, 'states/eV as supplied per source normalization_factor');
});

test('NOMAD Graph discovery rejects a response keyed to another entry before archive reads', async () => {
  let calls = 0;
  await assert.rejects(load(ENTRY, { fetchImpl: async () => {
    calls++;
    return jsonResponse(graphResponse(initialArchive(), 'another_valid_entry_id123'));
  } }), /Graph response did not match the requested entry and upload identity/u);
  assert.equal(calls, 1, 'mismatched Graph envelope must stop before array or geometry requests');
});

test('NOMAD rejects a selected Graph response bound to a different upload', async () => {
  let calls = 0;
  await assert.rejects(load(ENTRY, { fetchImpl: async () => {
    calls++;
    return calls === 1
      ? jsonResponse(graphResponse(initialArchive()))
      : jsonResponse(graphResponse(arrayArchive(), ENTRY, 'different-upload'));
  } }), /selected arrays Graph response did not match the requested entry and upload identity/u);
  assert.equal(calls, 2, 'mismatched upload identity stops before geometry or plotting data can commit');
});

test('NOMAD load keeps absolute energy reference when Fermi energy is absent', async () => {
  const first = initialArchive();
  delete first.data.archive.results.properties.electronic.band_structure_electronic[0].energy_fermi;
  delete first.data.archive.results.properties.electronic.dos_electronic[0].energy_fermi;
  let call = 0;
  const loaded = await load(ENTRY, { fetchImpl: async () => { call++; return call === 1 ? jsonResponse(graphResponse(first)) : call === 2 ? jsonResponse(arrayArchive()) : jsonResponse(systemArchive()); } });
  assert.equal(loaded.electronic.energyReference, 'absolute');
  assert.equal(loaded.electronic.fermiEVAbsolute, null);
  assert.equal(loaded.electronic.bands[0].segments[0].energies[0][0], 1);
});

test('NOMAD load uses each series Fermi energy and carries the value on each series', async () => {
  const first = initialArchive();
  first.data.archive.results.properties.electronic.band_structure_electronic[0].energy_fermi = 1e-19;
  first.data.archive.results.properties.electronic.dos_electronic[0].energy_fermi = 3.204353268e-19;
  let call = 0;
  const loaded = await load(ENTRY, { fetchImpl: async () => { call++; return call === 1 ? jsonResponse(graphResponse(first)) : call === 2 ? jsonResponse(arrayArchive()) : jsonResponse(systemArchive()); } });
  assert.equal(loaded.electronic.energyReference, 'Fermi level');
  assert.equal(loaded.electronic.fermiEVAbsolute, null, 'the top level does not invent one shared Fermi value');
  assert.ok(Math.abs(loaded.electronic.bands[0].fermiEVAbsolute - (1e-19 / 1.602176634e-19)) < 1e-12);
  assert.ok(Math.abs(loaded.electronic.bands[0].segments[0].energies[0][0] - ((1.602176634e-19 - 1e-19) / 1.602176634e-19)) < 1e-12);
  assert.equal(loaded.electronic.dos[0].fermiEVAbsolute, 2);
  assert.equal(loaded.electronic.dos[0].energies[0], -1);
});

test('NOMAD load rejects mixed Fermi referenced and absolute series', async () => {
  const first = initialArchive();
  delete first.data.archive.results.properties.electronic.band_structure_electronic[0].energy_fermi;
  let call = 0;
  await assert.rejects(load(ENTRY, { fetchImpl: async () => { call++; return call === 1 ? jsonResponse(graphResponse(first)) : call === 2 ? jsonResponse(arrayArchive()) : jsonResponse(systemArchive()); } }), /disagree on whether a Fermi reference is available/u);
});

test('NOMAD preserves original indexed Graph array positions without compacting missing indices', async () => {
  const first = initialArchive({
    pointer: '#/run/50/calculation/4/band_structure_electronic/7/segment/11',
  });
  first.data.archive.results.properties.electronic.dos_electronic[0].energies = '#/run/50/calculation/4/dos_electronic/9/energies';
  first.data.archive.results.properties.electronic.dos_electronic[0].total = ['#/run/50/calculation/4/dos_electronic/9/total/0'];
  let call = 0;
  let arrayRequest;
  let systemRequest;
  const loaded = await load(ENTRY, { fetchImpl: async (_url, init) => {
    call++;
    if (call === 1) return jsonResponse(graphResponse(first));
    if (call === 2) {
      arrayRequest = JSON.parse(init.body);
      const sparse = (index, value) => Object.assign(Array(index + 1).fill(null), { [index]: value });
      const selectedRun = { calculation: sparse(4, {
        system_ref: '#/run/0/system/3',
        band_structure_electronic: sparse(7, { segment: sparse(11, { kpoints: [[0, 0, 0], [0.5, 0, 0]], energies: [[[1, 2], [3, 4]]], endpoints_labels: ['Γ', 'X'] }) }),
        dos_electronic: sparse(9, { energies: [1.602176634e-19, 3.204353268e-19], total: sparse(0, { value: [1e19, 2e19], value_integrated: [10, 20], normalization_factor: 0.5 }) }),
      }) };
      return jsonResponse(graphResponse({ run: sparse(50, selectedRun) }));
    }
    systemRequest = JSON.parse(init.body);
    const geometry = systemArchive().data.archive.run[0].system[0];
    const sparse = (index, value) => Object.assign(Array(index + 1).fill(null), { [index]: value });
    return jsonResponse(graphResponse({ run: sparse(0, { system: sparse(3, geometry) }) }));
  } });
  const requested = arrayRequest.entries[ENTRY].archive;
  assert.ok(requested['run[50]']['calculation[4]']['band_structure_electronic[7]']['segment[11]']);
  assert.ok(requested['run[50]']['calculation[4]']['dos_electronic[9]']);
  assert.ok(systemRequest.entries[ENTRY].archive['run[0]']['system[3]'].atoms.positions);
  assert.equal(loaded.electronic.bands.length, 1);

  let compactCalls = 0;
  await assert.rejects(load(ENTRY, { fetchImpl: async () => {
    compactCalls++;
    return compactCalls === 1 ? jsonResponse(graphResponse(first)) : jsonResponse(arrayArchive());
  } }), /selected calculation has no valid internal system_ref/u,
  'a compact response cannot shift run 0 into selected run 50');
  assert.equal(compactCalls, 2, 'missing source indices fail before the system fetch');
});

test('NOMAD geometry omits singular or non-periodic cells and enforces the viewer site cap', async () => {
  const first = initialArchive();
  first.data.archive.results.properties.structures.structure_original.dimension_types = [1, 0, 1];
  let call = 0;
  const loaded = await load(ENTRY, { fetchImpl: async () => { call++; return call === 1 ? jsonResponse(graphResponse(first)) : call === 2 ? jsonResponse(arrayArchive()) : jsonResponse(systemArchive({ periodic: [true, false, true] })); } });
  assert.equal(loaded.metadata.providerCellStatus, 'unavailable');
  assert.equal(loaded.metadata.latticeVectors, undefined);

  call = 0;
  await assert.rejects(load(ENTRY, { fetchImpl: async () => { call++; return call === 1 ? jsonResponse(graphResponse(initialArchive())) : call === 2 ? jsonResponse(arrayArchive()) : jsonResponse(systemArchive({ labels: Array(25_001).fill('Si'), positions: Array.from({ length: 25_001 }, () => [0, 0, 0]) })); } }), /invalid or oversized calculation system atoms/u);
});

test('NOMAD load rejects untrusted references, mismatched IDs, malformed arrays, and invalid IDs', async () => {
  let calls = 0;
  await assert.rejects(load('https://evil.example', { fetchImpl: async () => { calls++; return jsonResponse({}); } }), /archive identifier/u);
  assert.equal(calls, 0);

  const hostile = initialArchive({ pointer: '#/https/evil.example/band.npy' });
  await assert.rejects(load(ENTRY, { fetchImpl: async () => jsonResponse(graphResponse(hostile)) }), /no bounded band and DOS array references/u);

  let call = 0;
  await assert.rejects(load(ENTRY, { fetchImpl: async () => {
    call++;
    return call === 1 ? jsonResponse(graphResponse(initialArchive())) : call === 2 ? jsonResponse({ ...arrayArchive(), entry_id: 'different-id', data: { ...arrayArchive().data, entry_id: 'different-id' } }) : jsonResponse(systemArchive());
  } }), /did not match the requested entry and upload identity/u);

  call = 0;
  await assert.rejects(load(ENTRY, { fetchImpl: async () => { call++; return call === 1 ? jsonResponse(graphResponse(initialArchive())) : call === 2 ? jsonResponse(arrayArchive({ kpoints: [[0, 0]], energies: [[[1, 2], [3, 4]]] })) : jsonResponse(systemArchive()); } }), /invalid or oversized band k-points/u);
});

test('NOMAD load refuses to truncate an archive that exceeds the segment cap', async () => {
  const tooMany = initialArchive();
  tooMany.data.archive.results.properties.electronic.band_structure_electronic[0].segment = Array(65).fill('#/run/0/calculation/0/band_structure_electronic/0/segment/0');
  let calls = 0;
  await assert.rejects(load(ENTRY, { fetchImpl: async () => { calls++; return jsonResponse(graphResponse(tooMany)); } }), /exceeds 64 band segments/u);
  assert.equal(calls, 1, 'oversized reference sets are rejected before requesting arrays');
});

test('NOMAD load rejects unsupported programs and untrusted system references before a third request', async () => {
  let calls = 0;
  await assert.rejects(load(ENTRY, { fetchImpl: async () => { calls++; return jsonResponse(graphResponse(initialArchive({ programName: 'ELK' }))); } }), /supported programs are VASP and FHI-aims/u);
  assert.equal(calls, 1);

  calls = 0;
  await assert.rejects(load(ENTRY, { fetchImpl: async () => {
    calls++;
    return calls === 1 ? jsonResponse(graphResponse(initialArchive())) : jsonResponse(arrayArchive({ systemRef: '#/https/evil.example/atoms' }));
  } }), /selected calculation has no valid internal system_ref/u);
  assert.equal(calls, 2, 'invalid references cannot trigger a third request');
});

test('NOMAD HTTP errors retain the bounded shared-client rate-limit contract', async () => {
  await assert.rejects(search('Si', { fetchImpl: async () => jsonResponse({ detail: 'busy' }, 429, { 'retry-after': '17' }) }), (error) => {
    assert.equal(error.name, 'DataSourceError');
    assert.equal(error.source, 'nomad-electronic');
    assert.equal(error.kind, 'rate-limit');
    assert.equal(error.retryAfterMs, 17_000);
    return true;
  });
});

test('NOMAD load observes caller cancellation before sending the Graph request', async () => {
  const controller = new AbortController();
  controller.abort(new DOMException('user canceled selection', 'AbortError'));
  let calls = 0;
  await assert.rejects(load(ENTRY, { signal: controller.signal, fetchImpl: async () => { calls++; return jsonResponse(graphResponse(initialArchive())); } }),
    error => error.name === 'AbortError');
  assert.equal(calls, 0, 'a canceled selection cannot send the Graph query');
});

test('NOMAD cancellation during the selected-array Graph phase stops before geometry and stays within the shared deadline', async () => {
  const controller = new AbortController();
  const started = performance.now();
  let calls = 0;
  await assert.rejects(load(ENTRY, { signal: controller.signal, fetchImpl: async (_url, init) => {
    calls++;
    if (calls === 1) return jsonResponse(graphResponse(initialArchive()));
    controller.abort(new DOMException('user canceled selected Graph read', 'AbortError'));
    if (init.signal.aborted) throw init.signal.reason;
    return new Promise((_, reject) => init.signal.addEventListener('abort', () => reject(init.signal.reason), { once: true }));
  } }), error => error.name === 'DataSourceError' && error.kind === 'aborted' && error.cause?.name === 'AbortError');
  assert.equal(calls, 2, 'caller cancellation cannot fall through to a third Graph geometry read');
  assert.ok(performance.now() - started < 1_000, 'cancellation settles promptly without consuming the 90-second deadline');
});
