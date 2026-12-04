import { boundedJson, DataSourceError, queryText } from './http.mjs';
import { parseFormula, resolveQuery, sameMolecularFormula } from './query.mjs';

const source = 'nomad-molecular-levels';
const base = 'https://nomad-lab.eu/prod/v1/api/v1';
const origin = new URL(base).origin;
const entryIdPattern = /^[A-Za-z0-9_-]{20,40}$/u;
const supportedPrograms = Object.freeze(['VASP', 'FHI-aims']);
const maxSearchHits = 20;
const maxSites = 25_000;
const maxSpinChannels = 4;
const maxKpoints = 1;
const maxLevels = 2_048;
const maxValues = 100_000;
const maxResponseBytes = 8 * 1024 * 1024;
const maxLoadTimeMs = 90_000;
const graphTimeoutMs = 30_000;
const joulesPerElectronVolt = 1.602176634e-19;
const plain = Object.freeze({ m_request: Object.freeze({ directive: 'plain' }) });

function cleanText(value, limit = 240) {
  if (typeof value !== 'string') return null;
  const result = value.replace(/[\u0000-\u001f\u007f]/gu, ' ').replace(/\s+/gu, ' ').trim();
  return result ? result.slice(0, limit) : null;
}

function idText(value) {
  const id = queryText(String(value), 'NOMAD entry ID', 40);
  if (!entryIdPattern.test(id)) throw new TypeError('NOMAD entry ID must be a 20–40 character archive identifier');
  return id;
}

function asMolecularIntent(query) {
  const raw = typeof query === 'string' ? query.trim() : '';
  if (typeof query === 'object' && query?.intent) return query;
  if (entryIdPattern.test(raw)) return { intent: 'identifier', text: raw, recordId: raw };
  return resolveQuery(query);
}

function queryBody(intent) {
  const query = {
    'quantities:all': ['run.calculation.eigenvalues'],
    'results.material.structural_type': 'molecule / cluster',
  };
  query['results.method.simulation.program_name:any'] = supportedPrograms;
  if (intent.intent === 'identifier') {
    const id = intent.recordId ?? intent.text;
    if (!entryIdPattern.test(String(id))) return null;
    query.entry_id = String(id);
  } else if (intent.intent === 'formula') {
    query['results.material.chemical_formula_hill'] = intent.formula.molecularFormula;
  } else return null;
  return query;
}

function makeSearchResult(hit) {
  const id = typeof hit?.entry_id === 'string' ? hit.entry_id : '';
  if (!entryIdPattern.test(id)) return null;
  const material = hit.results?.material ?? {};
  const programName = cleanText(hit.results?.method?.simulation?.program_name, 40);
  if (!supportedPrograms.includes(programName)) return null;
  const formula = cleanText(material.chemical_formula_hill ?? material.chemical_formula_descriptive, 120);
  const structuralType = cleanText(material.structural_type, 80);
  if (structuralType !== 'molecule / cluster') return null;
  return {
    id,
    source,
    title: `NOMAD ${formula ?? 'formula match'} formula candidate · ${programName} · calculation[0] levels candidate`,
    format: 'xyz',
    sourceUrl: `https://nomad-lab.eu/prod/v1/gui/search/entries/entry/id/${encodeURIComponent(id)}`,
    metadata: {
      formula,
      chemicalFormula: formula,
      reducedFormula: cleanText(material.chemical_formula_reduced, 120),
      programName,
      sourceStructuralType: structuralType,
      sourceStructuralDimensionality: cleanText(material.dimensionality, 40),
      mainfile: cleanText(hit.mainfile, 240),
      entryId: id,
      electronicCapabilities: ['molecular-energy-levels'],
      molecularSystemType: 'verified on load from the selected calculation system_ref',
      sourceScope: 'Formula match only; formula does not identify an isomer. Search filters the indexed molecule / cluster type, and loading checks calculation[0]/eigenvalues[0] plus its referenced system type.',
    },
    license: 'Review entry metadata',
  };
}

export async function search(query, { signal, fetchImpl } = {}) {
  const intent = asMolecularIntent(query);
  const bodyQuery = queryBody(intent);
  if (!bodyQuery) throw new DataSourceError(source, 'Use an exact molecular formula or NOMAD entry ID; names and isomer names are not indexed by this query.', { kind: 'unsupported-query' });
  const response = await boundedJson(`${base}/entries/query`, {
    source, allowedOrigins: [origin], signal, fetchImpl, maxBytes: 1_000_000,
    method: 'POST', headers: { 'content-type': 'application/json', accept: 'application/json' },
    body: JSON.stringify({
      owner: 'public',
      query: bodyQuery,
      pagination: { page_size: maxSearchHits, order_by: 'entry_id', order: 'asc' },
      required: { include: [
        'entry_id', 'mainfile', 'results.material.chemical_formula_hill',
        'results.material.chemical_formula_reduced', 'results.material.structural_type', 'results.material.dimensionality',
        'results.method.simulation.program_name',
      ] },
    }),
  });
  const hits = Array.isArray(response?.data) ? response.data.slice(0, maxSearchHits) : [];
  const expected = intent.intent === 'formula' ? intent.formula.molecularFormula : null;
  return hits.flatMap((hit) => {
    const result = makeSearchResult(hit);
    if (!result) return [];
    if (expected && !sameMolecularFormula(result.metadata.chemicalFormula, expected)) return [];
    return [result];
  });
}

function graphEnvelope(payload, entryId, uploadId, phase) {
  const entries = payload?.entries;
  const archive = entries?.[entryId]?.archive;
  if (!entries || Object.keys(entries).length !== 1 || !archive
    || archive.metadata?.entry_id !== entryId || archive.metadata?.upload_id !== uploadId) {
    throw new Error(`NOMAD molecular levels: ${phase} Graph response did not match the selected entry and upload identity`);
  }
  return archive;
}

function graphRequestBody(entryId, uploadId, archive) {
  const { metadata = {}, ...sections } = archive;
  return JSON.stringify({ entries: { [entryId]: { archive: {
    metadata: { entry_id: plain, upload_id: plain, ...metadata },
    ...sections,
  } } } });
}

function boundedReferenceIndices(match) {
  const indices = match.map(Number);
  if (indices.some((index) => !Number.isSafeInteger(index) || index < 0 || index > 1_000_000)) throw new Error('NOMAD molecular levels: invalid internal reference index');
  return indices;
}

function entryReference(value, energyEntryId, section) {
  if (typeof value !== 'string' || value.length > 200) return null;
  const internal = new RegExp(`^#/run/(\\d+)/${section}/(\\d+)$`, 'u').exec(value);
  if (internal) {
    const [run, index] = boundedReferenceIndices(internal.slice(1));
    return { path: value, entryId: energyEntryId, run, index, external: false };
  }
  const relative = new RegExp(`^\\.\\./upload/archive/([A-Za-z0-9_-]{20,40})#/run/(\\d+)/${section}/(\\d+)$`, 'u').exec(value);
  if (!relative || !entryIdPattern.test(relative[1])) return null;
  const [run, index] = boundedReferenceIndices(relative.slice(2));
  return { path: value, entryId: relative[1], run, index, external: relative[1] !== energyEntryId };
}

function systemReference(value, energyEntryId) {
  const reference = entryReference(value, energyEntryId, 'system');
  if (!reference) throw new Error('NOMAD molecular levels: selected calculation has no supported, bounded system_ref');
  return { ...reference, system: reference.index };
}

function methodReference(value, energyEntryId) {
  if (value == null) return null;
  const reference = entryReference(value, energyEntryId, 'method');
  if (!reference) throw new Error('NOMAD molecular levels: supplied method_ref is not a supported bounded archive reference');
  return { ...reference, method: reference.index };
}

function chooseGraphIndex(values, index, requestedIndices) {
  if (!Array.isArray(values)) return undefined;
  const unique = [...new Set(requestedIndices)].sort((a, b) => a - b);
  const position = unique.indexOf(index);
  if (position < 0) return undefined;
  // NOMAD Graph returns arrays compacted to requested indices when only a
  // sparse subset is selected. Preserve the original index explicitly.
  if (values.length === unique.length) return values[position];
  return values[index];
}

function finiteArray(value, label, { min = 0, max = maxValues } = {}) {
  if (!Array.isArray(value) || value.length < min || value.length > max || value.some((item) => !Number.isFinite(item))) {
    throw new Error(`NOMAD molecular levels: invalid or oversized ${label}`);
  }
  return value;
}

function validateMolecularSystem(system) {
  const type = cleanText(system?.type, 80);
  if (!type || !/^(?:molecule\s*\/\s*cluster|molecule|cluster)$/iu.test(type)) {
    throw new Error('NOMAD molecular levels: selected calculation system is not explicitly classified as molecule / cluster');
  }
  const atoms = system?.atoms;
  const labels = atoms?.labels;
  const positions = atoms?.positions;
  if (!Array.isArray(labels) || !labels.length || labels.length > maxSites || !Array.isArray(positions) || positions.length !== labels.length) {
    throw new Error(`NOMAD molecular levels: source-classified molecule has invalid or oversized Cartesian atoms (max ${maxSites})`);
  }
  if (labels.some((label) => typeof label !== 'string' || !/^[A-Z][a-z]?$/u.test(label))) throw new Error('NOMAD molecular levels: molecule geometry contains invalid chemical labels');
  const angstromPositions = positions.map((point) => {
    if (!Array.isArray(point) || point.length !== 3 || point.some((value) => !Number.isFinite(value))) throw new Error('NOMAD molecular levels: molecule positions must be finite Cartesian triples');
    const converted = point.map((value) => value * 1e10);
    if (converted.some((value) => !Number.isFinite(value))) throw new Error('NOMAD molecular levels: converted Cartesian coordinates exceed finite range');
    return converted;
  });
  const periodic = Array.isArray(atoms.periodic) && atoms.periodic.length === 3
    && atoms.periodic.every((value) => value === true || value === false || value === 0 || value === 1)
    ? atoms.periodic.map((value) => value === true || value === 1) : null;
  const sourceLattice = Array.isArray(atoms.lattice_vectors) && atoms.lattice_vectors.length === 3
    && atoms.lattice_vectors.every((row) => Array.isArray(row) && row.length === 3 && row.every(Number.isFinite))
    ? atoms.lattice_vectors.map((row) => row.map((value) => value * 1e10)) : null;
  if (sourceLattice?.some((row) => row.some((value) => !Number.isFinite(value)))) throw new Error('NOMAD molecular levels: converted source cell metadata exceed finite range');
  return { type, representative: system.is_representative === true, labels, angstromPositions, periodic, sourceLattice };
}

function assertGeometryFormula(labels, formula) {
  const parsed = parseFormula(formula);
  if (!parsed) throw new Error('NOMAD molecular levels: selected geometry formula is invalid');
  const counts = new Map();
  for (const label of labels) counts.set(label, (counts.get(label) || 0) + 1);
  if (counts.size !== parsed.counts.size || [...parsed.counts].some(([element, count]) => counts.get(element) !== count)) {
    throw new Error('NOMAD molecular levels: referenced system element counts do not match the selected calculation formula');
  }
}

function normalizeLevels(section) {
  const energies = section?.energies;
  const occupations = section?.occupations;
  const kpoints = section?.kpoints;
  if (!Array.isArray(energies) || energies.length < 1 || energies.length > maxSpinChannels) throw new Error('NOMAD molecular levels: source eigenvalue channels are missing or exceed the channel cap');
  if (!Array.isArray(kpoints) || kpoints.length !== maxKpoints
    || kpoints.some((point) => !Array.isArray(point) || point.length !== 3 || point.some((value) => !Number.isFinite(value)))) {
    throw new Error('NOMAD molecular levels: this view supports single-k-point molecular level arrays only; source k-point coordinates are missing, malformed, or multiple');
  }
  if (energies.some((channel) => !Array.isArray(channel) || channel.length !== kpoints.length)) throw new Error('NOMAD molecular levels: source energies do not align with k-points');
  if (occupations != null && (!Array.isArray(occupations) || occupations.length !== energies.length
    || occupations.some((channel) => !Array.isArray(channel) || channel.length !== kpoints.length))) {
    throw new Error('NOMAD molecular levels: supplied occupations do not align with source channels and k-points');
  }
  if (section?.spin_channel != null && !Array.isArray(section.spin_channel)
    && typeof section.spin_channel !== 'string' && !Number.isFinite(section.spin_channel)) {
    throw new Error('NOMAD molecular levels: supplied spin-channel metadata is malformed');
  }
  if (Array.isArray(section?.spin_channel) && (section.spin_channel.length !== energies.length
    || section.spin_channel.some((value) => typeof value !== 'string' && !Number.isFinite(value)))) {
    throw new Error('NOMAD molecular levels: supplied spin labels do not align with source channels');
  }
  let valueCount = 0;
  const levels = energies.map((channel, channelIndex) => {
    const channelOccupations = Array.isArray(occupations?.[channelIndex]) ? occupations[channelIndex] : null;
    if (channelOccupations && channelOccupations.length !== kpoints.length) throw new Error('NOMAD molecular levels: source occupations do not align with k-points');
    return {
      sourceChannelIndex: channelIndex,
      sourceSpinChannel: Array.isArray(section?.spin_channel) ? section.spin_channel[channelIndex] ?? null : section?.spin_channel ?? null,
      kpoints: channel.map((values, kpointIndex) => {
        finiteArray(values, 'molecular energy level values', { min: 1, max: maxLevels });
        valueCount += values.length;
        if (valueCount > maxValues) throw new Error('NOMAD molecular levels: source eigenvalue arrays exceed the value cap');
        let sourceOccupations = null;
        if (channelOccupations) {
          if (!Array.isArray(channelOccupations[kpointIndex]) || channelOccupations[kpointIndex].length !== values.length) throw new Error('NOMAD molecular levels: source occupations do not align with energy values');
          sourceOccupations = finiteArray(channelOccupations[kpointIndex], 'molecular occupation values', { min: values.length, max: values.length }).slice();
        }
        const energiesEV = values.map((value) => value / joulesPerElectronVolt);
        if (energiesEV.some((value) => !Number.isFinite(value))) throw new Error('NOMAD molecular levels: converted source energies exceed finite range');
        return {
          sourceKpointIndex: kpointIndex,
          kpoint: kpoints[kpointIndex].slice(),
          sourceEnergiesJ: values.slice(),
          energiesEV,
          sourceOccupations,
        };
      }),
    };
  });
  return { levels, valueCount };
}

export async function load(id, { signal, fetchImpl } = {}) {
  const entryId = idText(id);
  const startedAt = performance.now();
  const controller = new AbortController();
  const abortFromCaller = () => controller.abort(signal.reason ?? new DOMException('NOMAD molecular levels load aborted', 'AbortError'));
  if (signal?.aborted) abortFromCaller();
  else signal?.addEventListener('abort', abortFromCaller, { once: true });
  const totalTimer = setTimeout(() => controller.abort(new DOMException('NOMAD molecular levels total deadline exceeded', 'TimeoutError')), maxLoadTimeMs);
  const requestGraph = (targetEntryId, targetUploadId, archive) => {
    const remaining = maxLoadTimeMs - (performance.now() - startedAt);
    if (remaining <= 0) throw new DataSourceError(source, 'total retrieval deadline exceeded', { kind: 'timeout' });
    return boundedJson(`${base}/graph/query`, {
      source, allowedOrigins: [origin], signal: controller.signal, fetchImpl,
      maxBytes: maxResponseBytes, timeoutMs: Math.min(graphTimeoutMs, Math.floor(remaining)),
      method: 'POST', headers: { 'content-type': 'application/json', accept: 'application/json' },
      body: graphRequestBody(targetEntryId, targetUploadId, archive),
    });
  };
  let uploadId = null;
  try {
    if (controller.signal.aborted) throw controller.signal.reason ?? new DOMException('NOMAD molecular levels load aborted', 'AbortError');
    const initialResponse = await boundedJson(`${base}/graph/query`, {
      source, allowedOrigins: [origin], signal: controller.signal, fetchImpl,
      maxBytes: maxResponseBytes, timeoutMs: Math.min(graphTimeoutMs, maxLoadTimeMs),
      method: 'POST', headers: { 'content-type': 'application/json', accept: 'application/json' },
      body: JSON.stringify({ entries: { [entryId]: { archive: {
        metadata: { entry_id: plain, upload_id: plain, mainfile: plain, license: plain },
        results: { material: {
          chemical_formula_hill: plain, chemical_formula_reduced: plain, chemical_formula_descriptive: plain,
          structural_type: plain, dimensionality: plain,
        }, method: { simulation: { program_name: plain } } },
        'run[0]': { 'calculation[0]': {
          system_ref: plain,
          method_ref: plain,
          'eigenvalues[0]': { energies: plain, occupations: plain, kpoints: plain, spin_channel: plain },
        } },
      } } } }),
    });
    const initialArchive = initialResponse?.entries?.[entryId]?.archive;
    if (!initialArchive || Object.keys(initialResponse.entries).length !== 1
      || initialArchive.metadata?.entry_id !== entryId
      || typeof initialArchive.metadata?.upload_id !== 'string' || initialArchive.metadata.upload_id.length < 1 || initialArchive.metadata.upload_id.length > 128) {
      throw new Error('NOMAD molecular levels: Graph response did not match selected entry and upload identity');
    }
    uploadId = initialArchive.metadata.upload_id;
    const material = initialArchive.results?.material ?? {};
    const programName = cleanText(initialArchive.results?.method?.simulation?.program_name, 40);
    if (!supportedPrograms.includes(programName)) throw new Error(`NOMAD molecular levels: supported programs are ${supportedPrograms.join(' and ')}`);
    const formula = cleanText(material.chemical_formula_hill ?? material.chemical_formula_descriptive, 120);
    if (!formula || !parseFormula(formula)) throw new Error('NOMAD molecular levels: source formula is missing or invalid');
    const runIndex = 0, calculationIndex = 0, eigenvalueIndex = 0;
    const selectedRun = chooseGraphIndex(initialArchive.run, runIndex, [runIndex]);
    const selectedCalculation = chooseGraphIndex(selectedRun?.calculation, calculationIndex, [calculationIndex]);
    const reference = systemReference(selectedCalculation?.system_ref, entryId);
    const methodRef = methodReference(selectedCalculation?.method_ref, entryId);
    const section = chooseGraphIndex(selectedCalculation?.eigenvalues, eigenvalueIndex, [eigenvalueIndex]);
    if (!section) throw new Error('NOMAD molecular levels: calculation[0] has no selected eigenvalues[0]; this route does not infer that other calculations contain no levels.');
    const normalized = normalizeLevels(section);
    const geometryResponse = await requestGraph(reference.entryId, uploadId, {
      metadata: { mainfile: plain, license: plain },
      [`run[${reference.run}]`]: { [`system[${reference.system}]`]: {
        type: plain, is_representative: plain,
        chemical_composition_hill: plain,
        atoms: { labels: plain, positions: plain, periodic: plain, lattice_vectors: plain },
      } },
    });
    const geometryArchive = graphEnvelope(geometryResponse, reference.entryId, uploadId, 'molecular system');
    const systemRun = chooseGraphIndex(geometryArchive.run, reference.run, [reference.run]);
    const system = chooseGraphIndex(systemRun?.system, reference.system, [reference.system]);
    if (!system) throw new Error('NOMAD molecular levels: selected calculation system_ref is missing from the bounded Graph response');
    const geometry = validateMolecularSystem(system);
    assertGeometryFormula(geometry.labels, formula);
    const sourceSystemFormula = cleanText(system.chemical_composition_hill, 120);
    if (sourceSystemFormula && !sameMolecularFormula(sourceSystemFormula, formula)) throw new Error('NOMAD molecular levels: calculation geometry formula does not match the selected entry formula');
    const geometryMainfile = cleanText(geometryArchive.metadata?.mainfile, 240);
    const geometryLicense = cleanText(geometryArchive.metadata?.license, 120);
    const xyz = `${geometry.labels.length}\nNOMAD source-classified molecule / cluster; energyEntry=${entryId}; geometryEntry=${reference.entryId}; system_ref=${reference.path}; run=${reference.run}; calculation=0; formula=${formula}; coordinates=angstrom\n${geometry.labels.map((label, index) => `${label} ${geometry.angstromPositions[index].map((value) => value.toFixed(8)).join(' ')}`).join('\n')}\n`;
    const electronic = {
      kind: 'molecular-levels',
      energyUnits: 'eV',
      sourceEnergyUnits: 'J',
      energyReference: 'Source energy reference not supplied; values converted from J to eV without an offset.',
      sourceEnergyReference: null,
      sourceCalculationPath: `run[${runIndex}]/calculation[${calculationIndex}]/eigenvalues[${eigenvalueIndex}]`,
      sourceSystemRef: reference.path,
      sourceSystemEntryId: reference.entryId,
      sourceSystemType: geometry.type,
      sourceLevelCount: normalized.valueCount, sourceKpointCount: section.kpoints.length,
      levels: normalized.levels,
    };
    const metadata = {
      formula, chemicalFormula: formula,
      reducedFormula: cleanText(material.chemical_formula_reduced, 120),
      coordinateUnits: 'angstrom', sourceCoordinateUnits: 'meter', sourceFormat: 'NOMAD selected calculation system_ref',
      geometryType: 'Source-classified molecule / cluster; Cartesian coordinates',
      geometryDimension: 3, sourceStructuralDimensionality: cleanText(material.dimensionality, 40),
      siteCount: geometry.labels.length,
      programName, entryId, uploadId,
      mainfile: cleanText(initialArchive.metadata.mainfile, 240),
      sourceEnergyEntryId: entryId,
      sourceEnergyUploadId: uploadId,
      sourceEnergyLicense: cleanText(initialArchive.metadata.license, 120),
      sourceGeometryEntryId: reference.entryId,
      sourceGeometryUrl: `https://nomad-lab.eu/prod/v1/gui/search/entries/entry/id/${encodeURIComponent(reference.entryId)}`,
      sourceGeometryUploadId: geometryArchive.metadata.upload_id,
      sourceGeometryMainfile: geometryMainfile,
      sourceGeometryLicense: geometryLicense,
      sourceSystemRef: reference.path, sourceSystemType: geometry.type, sourceMethodRef: methodRef?.path || null,
      sourceMethodEntryId: methodRef?.entryId || null,
      sourceSystemRepresentative: geometry.representative,
      sourcePeriodicFlags: geometry.periodic,
      sourceLatticeVectorsAngstrom: geometry.sourceLattice,
      sourceCellTreatment: 'NOMAD classifies the referenced system as a molecule / cluster; source cell/PBC metadata is preserved but is not enabled as a periodic crystal cell.',
      sourceScope: `Public NOMAD VASP and FHI-aims archives; energy entry ${entryId} and geometry entry ${reference.entryId} are independently identity-bound and share the verified upload.`,
      description: `Source-provided eigenvalues from ${programName} ${electronic.sourceCalculationPath}; energy entry ${entryId} mainfile ${cleanText(initialArchive.metadata.mainfile, 240) ?? 'not supplied'} (license ${cleanText(initialArchive.metadata.license, 120) ?? 'not supplied'}). Geometry comes from exact system_ref ${reference.path} to entry ${reference.entryId}, mainfile ${geometryMainfile ?? 'not supplied'} (${geometry.type}; geometry-entry license ${geometryLicense ?? 'not supplied'}). ${methodRef ? `The selected calculation refers to method ${methodRef.path} in entry ${methodRef.entryId}.` : 'A method reference was not supplied for this calculation.'} Energies are converted from J to eV without shifting; source energy reference and spin labels are shown only if supplied. These are energy levels, not a spatial orbital grid.`,
      electronicCapabilities: ['molecular-energy-levels'],
      electronicSpatialOverlay: false,
      retrievedAt: new Date().toISOString(),
    };
    return {
      id: entryId,
      source,
      title: `NOMAD ${formula} formula match · ${programName} calculation[0] molecular levels`,
      format: 'xyz',
      data: xyz,
      metadata,
      sourceUrl: `https://nomad-lab.eu/prod/v1/gui/search/entries/entry/id/${encodeURIComponent(entryId)}`,
      license: cleanText(initialArchive.metadata.license, 120) ?? 'Review entry metadata',
      electronic,
    };
  } finally {
    clearTimeout(totalTimer);
    signal?.removeEventListener('abort', abortFromCaller);
  }
}
