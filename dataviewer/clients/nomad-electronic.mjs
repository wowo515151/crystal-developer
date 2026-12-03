import { boundedJson, DataSourceError, queryText } from './http.mjs';
import { resolveQuery, sameFormula } from './query.mjs';

const source = 'nomad-electronic';
const base = 'https://nomad-lab.eu/prod/v1/api/v1';
const origin = new URL(base).origin;
const entryIdPattern = /^[A-Za-z0-9_-]{20,40}$/u;
const supportedPrograms = Object.freeze(['VASP', 'FHI-aims']);
const electronicQuantities = Object.freeze([
  'results.properties.electronic.band_structure_electronic',
  'results.properties.electronic.dos_electronic',
]);
const electronVoltJoules = 1.602176634e-19;
const maxArchiveBytes = 8 * 1024 * 1024;
const maxArchiveIndex = 1_000_000;
const maxDistinctRuns = 2;
const maxDistinctCalculations = 2;
const maxBandStructures = 2;
const maxDos = 2;
const maxSegments = 64;
const maxPoints = 50_000;
const maxBands = 1_024;
const maxDosPoints = 100_000;
const maxSites = 25_000;
const maxLoadTimeMs = 90_000;
const archivePhaseTimeoutMs = 30_000;

function cleanText(value, limit = 240) {
  if (typeof value !== 'string') return null;
  const text = value.replace(/[\u0000-\u001f\u007f]/gu, ' ').replace(/\s+/gu, ' ').trim();
  return text ? text.slice(0, limit) : null;
}

function idText(value) {
  const id = queryText(String(value), 'NOMAD entry ID', 40);
  if (!entryIdPattern.test(id)) throw new TypeError('NOMAD entry ID must be a 20–40 character archive identifier');
  return id;
}

function itemFromSearch(hit) {
  const id = typeof hit?.entry_id === 'string' ? hit.entry_id : '';
  if (!entryIdPattern.test(id)) return null;
  const material = hit.results?.material ?? {};
  const programName = cleanText(hit.results?.method?.simulation?.program_name, 40);
  const properties = hit.results?.properties ?? {};
  const formula = cleanText(material.chemical_formula_reduced ?? material.chemical_formula_hill, 120);
  const available = Array.isArray(properties.available_properties) ? properties.available_properties : [];
  const capabilities = electronicQuantities
    .filter((path) => available.includes(path.split('.').at(-1)))
    .map((path) => path.split('.').at(-1));
  return {
    id,
    source,
    title: `NOMAD ${programName ?? 'electronic'} ${formula ?? id}`,
    format: 'xyz',
    sourceUrl: `https://nomad-lab.eu/prod/v1/gui/search/entries/entry/id/${encodeURIComponent(id)}`,
    metadata: {
      chemicalFormula: cleanText(material.chemical_formula_hill, 120),
      reducedFormula: cleanText(material.chemical_formula_reduced, 120),
      electronicCapabilities: capabilities,
      mainfile: cleanText(hit.mainfile, 240),
      programName,
      sourceScope: `${supportedPrograms.join(' and ')} simulation archives`,
    },
    license: 'Review entry metadata',
  };
}

export async function search(query, { signal, fetchImpl } = {}) {
  const rawText = typeof query === 'string' ? query.trim() : '';
  const intent = typeof query === 'object' && query?.intent ? query
    : entryIdPattern.test(rawText) ? { intent: 'identifier', text: rawText, recordId: rawText }
      : resolveQuery(query);
  if (intent.intent === 'phase') throw new TypeError('NOMAD electronic search cannot verify phases; use C to search carbon composition.');
  if (!['formula', 'identifier'].includes(intent.intent)) return [];

  const bodyQuery = { 'quantities:all': electronicQuantities };
  bodyQuery['results.method.simulation.program_name:any'] = supportedPrograms;
  if (intent.intent === 'identifier') {
    const id = intent.recordId ?? intent.text;
    if (!entryIdPattern.test(String(id))) return [];
    bodyQuery.entry_id = String(id);
  } else {
    bodyQuery['results.material.chemical_formula_reduced'] = intent.formula.canonical;
  }

  const json = await boundedJson(`${base}/entries/query`, {
    source, allowedOrigins: [origin], signal, fetchImpl, maxBytes: 1_000_000,
    method: 'POST', headers: { 'content-type': 'application/json', accept: 'application/json' },
    body: JSON.stringify({
      owner: 'public', query: bodyQuery,
      pagination: { page_size: 10, order_by: 'entry_id', order: 'asc' },
      required: { include: [
        'entry_id', 'upload_id', 'mainfile',
        'results.material.chemical_formula_hill', 'results.material.chemical_formula_reduced',
        'results.properties.available_properties', 'results.method.simulation.program_name',
      ] },
    }),
  });
  const hits = Array.isArray(json?.data) ? json.data.slice(0, 10) : [];
  return hits.flatMap((hit) => {
    const result = itemFromSearch(hit);
    if (!result) return [];
    if (!supportedPrograms.includes(result.metadata.programName)) return [];
    if (result.metadata.electronicCapabilities.length !== electronicQuantities.length) return [];
    if (intent.intent === 'formula' && !sameFormula(result.metadata.reducedFormula ?? result.metadata.chemicalFormula, intent.formula)) return [];
    return [result];
  });
}

function refsFromArchive(archive) {
  const root = archive?.results?.properties?.electronic;
  const allBands = Array.isArray(root?.band_structure_electronic) ? root.band_structure_electronic : [];
  const allDos = Array.isArray(root?.dos_electronic) ? root.dos_electronic : [];
  if (allBands.length > maxBandStructures || allDos.length > maxDos) throw new Error('NOMAD electronic: archive exceeds the band-structure or DOS object cap');
  const bands = allBands;
  const dos = allDos;
  const selectedSegments = [];
  const selectedDos = [];
  for (let bandIndex = 0; bandIndex < bands.length; bandIndex++) {
    const band = bands[bandIndex];
    if (!Array.isArray(band?.segment)) continue;
    if (selectedSegments.length + band.segment.length > maxSegments) throw new Error(`NOMAD electronic: archive exceeds ${maxSegments} band segments`);
    for (const pointer of band.segment) {
      const ref = parsePointer(pointer, /^run\/(\d+)\/calculation\/(\d+)\/band_structure_electronic\/(\d+)\/segment\/(\d+)$/u);
      if (ref && ref.run <= maxArchiveIndex && ref.calculation <= maxArchiveIndex && ref.band <= maxArchiveIndex && ref.segment <= maxArchiveIndex) {
        selectedSegments.push({ ...ref, bandIndex, kpoints: true, energies: true, endpointsLabels: true });
      }
    }
  }
  for (const item of dos) {
    const energies = parsePointer(item?.energies, /^run\/(\d+)\/calculation\/(\d+)\/dos_electronic\/(\d+)\/energies$/u);
    if (Array.isArray(item?.total) && item.total.length > 2) throw new Error('NOMAD electronic: archive exceeds two DOS spin channels');
    const totals = Array.isArray(item?.total) ? item.total.map((pointer) => parsePointer(pointer, /^run\/(\d+)\/calculation\/(\d+)\/dos_electronic\/(\d+)\/total\/(\d+)$/u)) : [];
    if (!energies || energies.run > maxArchiveIndex || energies.calculation > maxArchiveIndex || energies.dos > maxArchiveIndex) continue;
    for (const total of totals) {
      if (total && total.spin <= 1 && total.run === energies.run && total.calculation === energies.calculation && total.dos === energies.dos) selectedDos.push({ ...energies, dosIndex: dos.indexOf(item), spin: total.spin });
    }
  }
  if (!selectedSegments.length || !selectedDos.length) throw new Error('NOMAD electronic: entry has no bounded band and DOS array references');
  const runs = new Set([...selectedSegments, ...selectedDos].map((ref) => ref.run));
  const calculations = new Set([...selectedSegments, ...selectedDos].map((ref) => `${ref.run}/${ref.calculation}`));
  const bandObjects = new Set(selectedSegments.map((ref) => `${ref.run}/${ref.calculation}/${ref.band}`));
  const dosObjects = new Set(selectedDos.map((ref) => `${ref.run}/${ref.calculation}/${ref.dos}`));
  if (runs.size > maxDistinctRuns || calculations.size > maxDistinctCalculations || bandObjects.size > maxBandStructures || dosObjects.size > maxDos) {
    throw new Error('NOMAD electronic: archive exceeds distinct run, calculation, band, or DOS object caps');
  }
  return { bands, dos, selectedSegments, selectedDos };
}

function parsePointer(pointer, expression) {
  if (typeof pointer !== 'string' || pointer.length > 240 || !pointer.startsWith('#/')) return null;
  const match = expression.exec(pointer.slice(2));
  if (!match) return null;
  const nums = match.slice(1).map(Number);
  if (nums.some((n) => !Number.isSafeInteger(n) || n < 0 || n > maxArchiveIndex)) return null;
  if (expression.source.includes('band_structure')) return { run: nums[0], calculation: nums[1], band: nums[2], segment: nums[3] };
  if (expression.source.includes('dos_electronic')) return nums.length === 4
    ? { run: nums[0], calculation: nums[1], dos: nums[2], spin: nums[3] }
    : { run: nums[0], calculation: nums[1], dos: nums[2] };
  return null;
}

function requiredArrays(refs) {
  const required = {};
  const setPath = (segments, value) => {
    let node = required;
    for (let i = 0; i < segments.length - 1; i++) node = node[segments[i]] ??= {};
    node[segments.at(-1)] = value;
  };
  const bandKeys = new Set();
  for (const ref of refs.selectedSegments) {
    setPath([`run[${ref.run}]`, `calculation[${ref.calculation}]`, 'system_ref'], '*');
    const prefix = [`run[${ref.run}]`, `calculation[${ref.calculation}]`, `band_structure_electronic[${ref.band}]`, `segment[${ref.segment}]`];
    const key = prefix.slice(0, 3).join('/');
    if (!bandKeys.has(key)) {
      setPath(prefix.slice(0, 3).concat('segment'), { kpoints: '*', energies: '*', endpoints_labels: '*' });
      bandKeys.add(key);
    }
  }
  const dosEnergyKeys = new Set();
  for (const ref of refs.selectedDos) {
    const prefix = [`run[${ref.run}]`, `calculation[${ref.calculation}]`, `dos_electronic[${ref.dos}]`];
    setPath([`run[${ref.run}]`, `calculation[${ref.calculation}]`, 'system_ref'], '*');
    const key = prefix.join('/');
    if (!dosEnergyKeys.has(key)) {
      setPath([...prefix, 'energies'], '*');
      dosEnergyKeys.add(key);
    }
    setPath([...prefix, `total[${ref.spin}]`], '*');
  }
  return required;
}

function calculationAt(archive, ref, requested) {
  const runs = [...new Set(requested.map((x) => x.run))];
  const calculations = [...new Set(requested.filter((x) => x.run === ref.run).map((x) => x.calculation))];
  const run = choose(archive?.run, ref.run, runs);
  return choose(run?.calculation, ref.calculation, calculations);
}

function choose(array, index, requestedIndices) {
  if (!Array.isArray(array)) return undefined;
  const compactIndex = requestedIndices.indexOf(index);
  if (compactIndex >= 0 && array.length === requestedIndices.length && requestedIndices.some((value, i) => value !== i)) return array[compactIndex];
  if (array.length > index) return array[index];
  return compactIndex >= 0 ? array[compactIndex] : undefined;
}

function atRefPath(archive, ref, kind, requested) {
  const calc = calculationAt(archive, ref, requested);
  if (kind === 'segment') {
    const bands = [...new Set(requested.filter((x) => x.run === ref.run && x.calculation === ref.calculation).map((x) => x.band))];
    const band = choose(calc?.band_structure_electronic, ref.band, bands);
    const segments = requested.filter((x) => x.run === ref.run && x.calculation === ref.calculation && x.band === ref.band).map((x) => x.segment);
    return choose(band?.segment, ref.segment, segments);
  }
  const dosIds = [...new Set(requested.filter((x) => x.run === ref.run && x.calculation === ref.calculation).map((x) => x.dos))];
  const dos = choose(calc?.dos_electronic, ref.dos, dosIds);
  return dos;
}

function systemRefsFromArchive(archive, refs) {
  const selected = [...refs.selectedSegments, ...refs.selectedDos];
  const unique = new Map();
  for (const item of selected) {
    const key = `${item.run}/${item.calculation}`;
    if (unique.has(key)) continue;
    const calculation = calculationAt(archive, item, selected);
    const pointer = calculation?.system_ref;
    if (typeof pointer !== 'string' || pointer.length > 160 || !pointer.startsWith('#/')) continue;
    const match = /^run\/(\d+)\/system\/(\d+)$/u.exec(pointer.slice(2));
    if (!match) continue;
    const [systemRun, system] = match.slice(1).map(Number);
    if (![systemRun, system].every((n) => Number.isSafeInteger(n) && n >= 0 && n <= maxArchiveIndex)) continue;
    unique.set(key, { run: systemRun, system, calculationRun: item.run, calculation: item.calculation });
  }
  if (!unique.size) throw new Error('NOMAD electronic: selected calculation has no valid internal system_ref');
  if (unique.size > maxDistinctCalculations) throw new Error('NOMAD electronic: archive exceeds the referenced system cap');
  return [...unique.values()];
}

function requiredSystems(systemRefs) {
  const required = {};
  for (const ref of systemRefs) {
    required[`run[${ref.run}]`] ??= {};
    required[`run[${ref.run}]`][`system[${ref.system}]`] = { atoms: {
      labels: '*', positions: '*', lattice_vectors: '*', periodic: '*',
    } };
  }
  return required;
}

function finiteVector(value, length, label) {
  if (!Array.isArray(value) || (length != null && value.length !== length) || value.some((n) => !Number.isFinite(n))) throw new Error(`NOMAD electronic: invalid ${label}`);
  return value;
}

function buildGeometry(archive, systemRefs, material, entryId, programName) {
  const ref = systemRefs[0];
  const runIds = [...new Set(systemRefs.map((item) => item.run))];
  const systemIds = systemRefs.filter((item) => item.run === ref.run).map((item) => item.system);
  const run = choose(archive?.run, ref.run, runIds);
  const system = choose(run?.system, ref.system, systemIds);
  const atoms = system?.atoms;
  const latticeRaw = atoms?.lattice_vectors;
  const positionsRaw = atoms?.positions;
  const labels = atoms?.labels;
  if (!Array.isArray(labels) || !Array.isArray(positionsRaw) || labels.length !== positionsRaw.length || labels.length > maxSites) throw new Error(`NOMAD electronic: invalid or oversized calculation system atoms (max ${maxSites})`);
  if (labels.some((label) => typeof label !== 'string' || !/^[A-Z][a-z]?$/u.test(label))) throw new Error('NOMAD electronic: calculation system contains invalid chemical labels');
  const positions = positionsRaw.map((point) => finiteVector(point, 3, 'Cartesian system position').map((n) => n * 1e10));
  const symbols = labels;
  const validLattice = Array.isArray(latticeRaw) && latticeRaw.length === 3 && latticeRaw.every((row) => Array.isArray(row) && row.length === 3 && row.every(Number.isFinite));
  const lattice = validLattice ? latticeRaw.map((row) => row.map((n) => n * 1e10)) : null;
  const periodic = Array.isArray(atoms?.periodic) && atoms.periodic.length === 3 && atoms.periodic.every((value) => value === true || value === 1) && usableCell(lattice);
  const formula = cleanText(material.chemical_formula_descriptive ?? material.chemical_formula_hill, 120);
  const reducedFormula = cleanText(material.chemical_formula_reduced, 120);
  const data = `${symbols.length}\nCrystalDeveloper NOMAD ${programName} electronic; entry=${entryId}; formula=${formula ?? 'unknown'}; units=angstrom\n${symbols.map((symbol, i) => `${symbol} ${positions[i].map((v) => v.toFixed(6)).join(' ')}`).join('\n')}\n`;
  const metadata = { chemicalFormula: formula, reducedFormula, coordinateUnits: 'angstrom', sourceCoordinateUnits: 'meter', sourceFormat: 'NOMAD archive JSON', siteCount: symbols.length,
    programName, sourceScope: `${supportedPrograms.join(' and ')} simulation archives`,
    structureRelation: 'System referenced by a selected calculation; electronic arrays are displayed separately without a spatial overlay',
    electronicSpatialOverlay: false };
  if (periodic) metadata.latticeVectors = lattice;
  else {
    metadata.providerCellStatus = 'unavailable';
    metadata.geometryType = 'Cartesian atoms; provider cell unavailable or non-periodic';
  }
  return { data, metadata };
}

function usableCell(lattice) {
  if (!lattice) return false;
  const [a, b, c] = lattice;
  const determinant = a[0] * (b[1] * c[2] - b[2] * c[1]) - a[1] * (b[0] * c[2] - b[2] * c[0]) + a[2] * (b[0] * c[1] - b[1] * c[0]);
  const scale = Math.max(...lattice.map((row) => Math.hypot(...row)));
  return Number.isFinite(determinant) && scale > 0 && Math.abs(determinant) >= Math.max(1e-8, 1e-12 * scale ** 3);
}

function normalizeElectronic(archive, refs) {
  const segmentsByBand = new Map();
  const energyReferences = [];
  for (const ref of refs.selectedSegments) {
    const segment = atRefPath(archive, ref, 'segment', refs.selectedSegments);
    if (!segment) throw new Error('NOMAD electronic: referenced band segment was absent from the bounded response');
    const kpoints = segment.kpoints;
    const energies = segment.energies;
    const bandMetadata = refs.bands[ref.bandIndex];
    const fermiJ = Number.isFinite(bandMetadata?.energy_fermi) ? bandMetadata.energy_fermi : null;
    const shift = fermiJ ?? 0;
    if (!Array.isArray(kpoints) || kpoints.length < 1 || kpoints.length > maxPoints || kpoints.some((point) => !Array.isArray(point) || point.length !== 3 || point.some((n) => !Number.isFinite(n)))) throw new Error('NOMAD electronic: invalid or oversized band k-points');
    if (!Array.isArray(energies) || energies.length < 1 || energies.length > 2) throw new Error('NOMAD electronic: invalid spin channels in band energies');
    const seriesKey = `${ref.run}/${ref.calculation}/${ref.bandIndex}`;
    const spinSegments = segmentsByBand.get(seriesKey) ?? new Map();
    for (let spin = 0; spin < energies.length; spin++) {
      const rows = energies[spin];
      if (!Array.isArray(rows) || rows.length !== kpoints.length || rows.some((row) => !Array.isArray(row) || row.length < 1 || row.length > maxBands || row.some((n) => !Number.isFinite(n)))) throw new Error('NOMAD electronic: band energies do not align with k-points or exceed the band cap');
      const normalized = rows.map((row) => row.map((n) => (n - shift) / electronVoltJoules));
      const list = spinSegments.get(spin) ?? [];
      const labels = Array.isArray(segment.endpoints_labels) && segment.endpoints_labels.length === 2 ? segment.endpoints_labels.map((v) => cleanText(v, 32)) : null;
      list.push({ kpoints, energies: normalized, ...(labels ? { labels } : {}) });
      spinSegments.set(spin, list);
    }
    spinSegments.fermiJ = fermiJ;
    segmentsByBand.set(seriesKey, spinSegments);
  }
  const bands = [];
  for (const spinSegments of segmentsByBand.values()) {
    const fermiJ = spinSegments.fermiJ;
    energyReferences.push(fermiJ != null);
    for (const [spin, segments] of [...spinSegments].filter(([key]) => Number.isInteger(key)).sort(([a], [b]) => a - b)) {
      bands.push({ spin, energyReference: fermiJ == null ? 'absolute' : 'Fermi level', fermiEVAbsolute: fermiJ == null ? null : fermiJ / electronVoltJoules, segments });
    }
  }

  const dos = [];
  const handled = new Set();
  for (const ref of refs.selectedDos) {
    const key = `${ref.run}/${ref.calculation}/${ref.dos}`;
    if (handled.has(key)) continue;
    handled.add(key);
    const data = atRefPath(archive, ref, 'dos', refs.selectedDos);
    const energies = data?.energies;
    if (!Array.isArray(energies) || energies.length < 2 || energies.length > maxDosPoints || energies.some((n) => !Number.isFinite(n))) throw new Error('NOMAD electronic: invalid or oversized DOS energy grid');
    const dosMetadata = refs.dos[ref.dosIndex];
    const fermiJ = Number.isFinite(dosMetadata?.energy_fermi) ? dosMetadata.energy_fermi : null;
    const shift = fermiJ ?? 0;
    energyReferences.push(fermiJ != null);
    for (const spinRef of refs.selectedDos.filter((x) => `${x.run}/${x.calculation}/${x.dos}` === key)) {
      const totalIndex = refs.selectedDos.filter((x) => `${x.run}/${x.calculation}/${x.dos}` === key).map((x) => x.spin);
      const total = choose(data.total, spinRef.spin, totalIndex);
      const values = total?.value;
      if (!Array.isArray(values) || values.length !== energies.length || values.some((n) => !Number.isFinite(n) || n < 0)) throw new Error('NOMAD electronic: DOS values are missing, negative, or misaligned');
      const factor = Number.isFinite(total.normalization_factor) ? total.normalization_factor : null;
      dos.push({ spin: spinRef.spin, energyReference: fermiJ == null ? 'absolute' : 'Fermi level', fermiEVAbsolute: fermiJ == null ? null : fermiJ / electronVoltJoules,
        energies: energies.map((n) => (n - shift) / electronVoltJoules), values: values.map((n) => n * electronVoltJoules), normalizationFactor: factor });
    }
  }
  if (new Set(energyReferences).size > 1) throw new Error('NOMAD electronic: selected band and DOS series disagree on whether a Fermi reference is available');
  const hasFermi = energyReferences[0] === true;
  const fermiValues = [...bands, ...dos].map((item) => item.fermiEVAbsolute).filter(Number.isFinite);
  return { kind: 'bands-dos', energyUnits: 'eV', energyReference: hasFermi ? 'Fermi level' : 'absolute',
    fermiEVAbsolute: fermiValues.length && fermiValues.every((n) => n === fermiValues[0]) ? fermiValues[0] : null,
    dosNormalization: 'states/eV as supplied per source normalization_factor', bands, dos };
}

export async function load(id, { signal, fetchImpl } = {}) {
  const entryId = idText(id);
  const archiveUrl = `${base}/entries/${encodeURIComponent(entryId)}/archive/query`;
  const graphUrl = `${base}/graph/query`;
  const startedAt = performance.now();
  const loadController = new AbortController();
  const abortFromCaller = () => loadController.abort(signal.reason ?? new DOMException('NOMAD load aborted', 'AbortError'));
  if (signal?.aborted) abortFromCaller();
  else signal?.addEventListener('abort', abortFromCaller, { once: true });
  const loadTimer = setTimeout(() => loadController.abort(new DOMException('NOMAD total load deadline exceeded', 'TimeoutError')), maxLoadTimeMs);
  const remainingMs = () => Math.max(0, maxLoadTimeMs - (performance.now() - startedAt));
  const requestArchive = (body, timeoutMs) => {
    if (timeoutMs <= 0) throw new DataSourceError(source, 'total retrieval deadline exceeded', { kind: 'timeout' });
    return boundedJson(archiveUrl, {
      source, allowedOrigins: [origin], signal: loadController.signal, fetchImpl, maxBytes: maxArchiveBytes,
      timeoutMs: Math.min(archivePhaseTimeoutMs, Math.floor(timeoutMs)),
      method: 'POST', headers: { 'content-type': 'application/json', accept: 'application/json' }, body,
    });
  };
  const requestGraph = (body, timeoutMs) => {
    if (timeoutMs <= 0) throw new DataSourceError(source, 'total retrieval deadline exceeded', { kind: 'timeout' });
    return boundedJson(graphUrl, {
      source, allowedOrigins: [origin], signal: loadController.signal, fetchImpl, maxBytes: maxArchiveBytes,
      timeoutMs: Math.min(archivePhaseTimeoutMs, Math.floor(timeoutMs)),
      method: 'POST', headers: { 'content-type': 'application/json', accept: 'application/json' }, body,
    });
  };
  try {
    if (loadController.signal.aborted) throw loadController.signal.reason ?? new DOMException('NOMAD load aborted', 'AbortError');
    const plain = { m_request: { directive: 'plain' } };
    const pointerQuery = JSON.stringify({ entries: { [entryId]: { archive: {
      metadata: { entry_id: plain, upload_id: plain, mainfile: plain, license: plain },
      results: {
        material: { chemical_formula_descriptive: plain, chemical_formula_reduced: plain, chemical_formula_hill: plain },
        method: { simulation: { program_name: plain } },
        properties: { electronic: {
          band_structure_electronic: { segment: plain, energy_fermi: plain },
          dos_electronic: { energies: plain, total: plain, energy_fermi: plain },
        } },
      },
    } } } });
  const initial = await requestGraph(pointerQuery, remainingMs());
  const entries = initial?.entries;
  const initialArchive = entries?.[entryId]?.archive;
  if (!entries || Object.keys(entries).length !== 1 || !initialArchive
    || initialArchive?.metadata?.entry_id !== entryId || typeof initialArchive?.metadata?.upload_id !== 'string'
    || initialArchive.metadata.upload_id.length < 1 || initialArchive.metadata.upload_id.length > 128) {
    throw new Error('NOMAD electronic: Graph response did not match the requested entry and upload identity');
  }
  const programName = initialArchive?.results?.method?.simulation?.program_name;
  if (!supportedPrograms.includes(programName)) throw new Error(`NOMAD electronic: supported programs are ${supportedPrograms.join(' and ')}`);
  const refs = refsFromArchive(initialArchive);
  const arrayTimeoutMs = Math.min(archivePhaseTimeoutMs, Math.floor(remainingMs() - archivePhaseTimeoutMs));
  const arrays = await requestArchive(JSON.stringify({ required: requiredArrays(refs) }), arrayTimeoutMs);
  const archive = arrays?.data?.archive;
  if (arrays?.data?.entry_id !== entryId || !archive?.run) throw new Error('NOMAD electronic: array response did not match the requested entry ID');
  const systemRefs = systemRefsFromArchive(archive, refs);
  const systemTimeoutMs = Math.min(archivePhaseTimeoutMs, Math.floor(remainingMs()));
  const systems = await requestArchive(JSON.stringify({ required: requiredSystems(systemRefs) }), systemTimeoutMs);
  const systemArchive = systems?.data?.archive;
  if (systems?.data?.entry_id !== entryId || !systemArchive?.run) throw new Error('NOMAD electronic: calculation system response did not match the requested entry ID');
  const geometry = buildGeometry(systemArchive, systemRefs, initialArchive.results.material, entryId, programName);
  const metadata = {
    ...geometry.metadata,
    electronicCapabilities: ['band_structure_electronic', 'dos_electronic'],
    description: 'Cartesian positions from the selected calculation system_ref are converted from NOMAD meters to angstroms. Band and DOS arrays are converted to eV and shown separately without a spatial overlay.',
    retrievedAt: new Date().toISOString(),
  };
  return {
    id: entryId, source, title: `NOMAD ${programName} ${geometry.metadata.chemicalFormula ?? entryId}`, format: 'xyz', data: geometry.data,
    metadata, sourceUrl: `https://nomad-lab.eu/prod/v1/gui/search/entries/entry/id/${encodeURIComponent(entryId)}`,
    license: cleanText(initialArchive.metadata.license, 120) ?? 'Review entry metadata',
    electronic: normalizeElectronic(archive, refs),
  };
  } finally {
    clearTimeout(loadTimer);
    signal?.removeEventListener('abort', abortFromCaller);
  }
}
