import { boundedJson, DataSourceError, queryText } from './http.mjs';
import { parseFormula, resolveQuery, sameFormula } from './query.mjs';

const commonLicense = 'OPTIMADE standardizes API access, not provider data rights. Check the provider record and source terms before reuse.';
export const optimadeProviders = Object.freeze(Object.fromEntries(Object.entries({
  'optimade-aflow': { id: 'optimade-aflow', name: 'AFLOW', base: 'https://aflow.org/API/optimade', homepage: 'https://aflow.org', sourceUrl: 'https://providers.optimade.org/index-metadbs/aflow/v1/links', license: 'AFLOW data are openly accessible; check AFLOW attribution and reuse terms for each record.' },
  'optimade-alexandria': { id: 'optimade-alexandria', name: 'Alexandria (PBE)', base: 'https://alexandria.icams.rub.de/pbe', homepage: 'https://alexandria.icams.rub.de', sourceUrl: 'https://providers.optimade.org/index-metadbs/alexandria/v1/links', spaceGroupProperty: '_alexandria_space_group', license: commonLicense },
  'optimade-cod': { id: 'optimade-cod', name: 'Crystallography Open Database (OPTIMADE)', base: 'https://www.crystallography.net/cod/optimade', homepage: 'https://www.crystallography.net/cod', sourceUrl: 'https://www.optimade.org/providers-dashboard/providers/cod.html', license: 'COD is documented as open access; cite the database and original publication, and verify record-level rights before republication.' },
  'optimade-jarvis': { id: 'optimade-jarvis', name: 'JARVIS-DFT', base: 'https://jarvis.nist.gov/optimade/jarvisdft', homepage: 'https://jarvis.nist.gov', sourceUrl: 'https://providers.optimade.org/index-metadbs/jarvis/v1/links', trailingSlash: true, license: commonLicense },
  'optimade-oqmd': { id: 'optimade-oqmd', name: 'OQMD', base: 'https://oqmd.org/optimade', homepage: 'https://oqmd.org', sourceUrl: 'https://providers.optimade.org/index-metadbs/oqmd/v1/links', license: commonLicense },
  // NOMAD's official provider info page lists this OPTIMADE base; the client appends /v1/structures.
  'optimade-nomad': { id: 'optimade-nomad', name: 'NOMAD', base: 'https://nomad-lab.eu/prod/v1/optimade', entriesBase: 'https://nomad-lab.eu/prod/v1/api/v1', homepage: 'https://nomad-lab.eu', sourceUrl: 'https://providers.optimade.org/index-metadbs/nmd/v1/links', license: commonLicense },
  'optimade-mp': { id: 'optimade-mp', name: 'Materials Project (OPTIMADE)', base: 'https://optimade.materialsproject.org', homepage: 'https://materialsproject.org', sourceUrl: 'https://www.optimade.org/providers-dashboard/providers/mp.html', license: 'Materials Project data are public; cite the database version and follow current Materials Project terms.' },
  'materials-cloud-mc3d-pbesol-v2': { id: 'materials-cloud-mc3d-pbesol-v2', name: 'Materials Cloud MC3D PBEsol-v2', base: 'https://optimade.materialscloud.org/main/mc3d-pbesol-v2', homepage: 'https://archive.materialscloud.org/record/2025.139', sourceUrl: 'https://optimade.materialscloud.org/main/mc3d-pbesol-v2/v1/', license: 'Public OPTIMADE endpoint; the dataset record does not state a license in the viewed metadata. Cite DOI 10.24435/materialscloud:jn-ac and verify upstream source rights before republication.' },
  'materials-cloud-mc3d-pbe-v1': { id: 'materials-cloud-mc3d-pbe-v1', name: 'Materials Cloud MC3D PBE-v1', base: 'https://optimade.materialscloud.org/main/mc3d-pbe-v1', homepage: 'https://optimade.materialscloud.org/', sourceUrl: 'https://optimade.materialscloud.org/', license: 'PSDI lists multiple licenses for this dataset. Some original starting CIFs or ICSD/MPDS provenance may be withheld where redistribution is restricted; this endpoint serves its published final DFT-relaxed structures. Check record-level terms before reuse, cite MC3D, and retain returned provenance and source URLs.' },
  'optimade-odbx-gnome': { id: 'optimade-odbx-gnome', name: 'Open Database of Xtals · GNoME', base: 'https://optimade-gnome.odbx.science', homepage: 'https://odbx.science', sourceUrl: 'https://www.optimade.org/providers-dashboard/providers/odbx.html', license: 'CC BY-NC 4.0 per the PSDI dataset record; noncommercial use with attribution only. Cite GNoME and verify applicable source-record terms.' },
  'optimade-odbx-misc': { id: 'optimade-odbx-misc', name: 'Open Database of Xtals · Miscellaneous discovery data', base: 'https://optimade-misc.odbx.science', homepage: 'https://odbx.science', sourceUrl: 'https://www.optimade.org/providers-dashboard/providers/odbx.html', license: commonLicense },
  'optimade-matterverse': { id: 'optimade-matterverse', name: 'Matterverse', base: 'https://optimade.matterverse.ai', homepage: 'https://matterverse.ai', sourceUrl: 'https://providers.optimade.org/index-metadbs/matterverse/v1/links', searchStructureFields: true, filteredRecordLoad: true, license: 'Public OPTIMADE endpoint; verify Matterverse record and dataset terms before reuse.' },
  'optimade-anyterial-altermagnets': { id: 'optimade-anyterial-altermagnets', name: 'Anyterial Altermagnets', base: 'https://altermagnets.anyterial.se/optimade/amdb', homepage: 'https://www.anyterial.se', sourceUrl: 'https://www.optimade.org/providers-dashboard/providers/anyterial.html', license: 'Provider describes its databases as open; confirm the dataset terms and record attribution before reuse.' },
}).map(([id, provider]) => [id, Object.freeze(provider)])));

const sourceFor = (provider) => provider.id;
const structuresUrl = (provider) => `${provider.base}/v1/structures${provider.trailingSlash ? '/' : ''}`;

function compositionFilter(intent, provider) {
  const spaceGroupProperty = provider.spaceGroupProperty ?? 'space_group_it_number';
  if (intent.intent === 'phase') return `chemical_formula_reduced="${intent.phase.formula}" AND ${spaceGroupProperty}=${intent.phase.spaceGroupITNumber}`;
  if (intent.intent === 'formula') return `chemical_formula_reduced="${intent.formula.canonical}"`;
  if (intent.intent === 'identifier') return `id="${String(intent.recordId ?? intent.numericId).replaceAll('"', '\\"')}"`;
  throw new TypeError('OPTIMADE search requires an exact formula or named phase');
}

const dimensionTypesRawLimit = 16 * 1024;
const standardDimensionTypes = (value) => Array.isArray(value) && value.length === 3
  && value.every(item => Number.isInteger(item) && (item === 0 || item === 1));
function sourceDimensionTypesMetadata(attributes) {
  if (!Object.hasOwn(attributes, 'dimension_types')) return { dimensionTypesSourcePresence: 'not-supplied' };
  if (attributes.dimension_types === null) return { dimensionTypesRaw: null };
  if (standardDimensionTypes(attributes.dimension_types)) return {};
  const encoded = JSON.stringify(attributes.dimension_types);
  if (typeof encoded !== 'string') return { dimensionTypesRawCaptureStatus: { kind: 'crystaldeveloper.dimension-types-raw-omission', status: 'not-json-serializable' } };
  const bytes = new TextEncoder().encode(encoded).byteLength;
  return bytes <= dimensionTypesRawLimit
    ? { dimensionTypesRaw: JSON.parse(encoded) }
    : { dimensionTypesRawCaptureStatus: { kind: 'crystaldeveloper.dimension-types-raw-omission', status: 'omitted-over-limit', utf8Bytes: bytes, limitBytes: dimensionTypesRawLimit } };
}

function itemResult(provider, item) {
  const attr = item.attributes ?? {};
  return { id: String(item.id), source: provider.id,
    title: `${provider.name} ${attr.chemical_formula_descriptive ?? attr.chemical_formula_reduced ?? item.id}`,
    format: 'xyz', sourceUrl: `${provider.base}/v1/structures/${encodeURIComponent(String(item.id))}${provider.trailingSlash ? '/' : ''}`,
    metadata: { chemicalFormula: attr.chemical_formula_descriptive ?? null, reducedFormula: attr.chemical_formula_reduced ?? null,
      nsites: attr.nsites ?? null, latticeVectors: attr.lattice_vectors ?? null,
      spaceGroupITNumber: attr.space_group_it_number ?? attr._alexandria_space_group ?? null }, license: provider.license };
}

const nomadEntryIdPattern = /^[A-Za-z0-9_-]{20,40}$/u;
const nomadFallbackCacheMs = 5 * 60_000;
const nomadFallbackCacheLimit = 20;
const nomadFallbackMaxSites = 25_000;
const sourceGeometryBindingMaxBytes = 48 * 1024;
const dualCoordinateAbsoluteToleranceAngstrom = 1e-6;
const dualCoordinateRelativeTolerance = 1e-10;

function sourceGeometryBinding(attributes, symbols, positions, hasUsableCell) {
  // A JSON null denotes an unavailable representation. Validate every
  // supplied array, even when the other representation already suffices.
  const cartesianPresent = Object.hasOwn(attributes, 'cartesian_site_positions') && attributes.cartesian_site_positions !== null;
  const fractionalPresent = Object.hasOwn(attributes, 'fractional_site_positions') && attributes.fractional_site_positions !== null;
  const cartesian = attributes.cartesian_site_positions;
  const fractional = attributes.fractional_site_positions;
  const validRows = value => Array.isArray(value) && value.length === symbols.length
    && value.every(row => Array.isArray(row) && row.length === 3 && row.every(Number.isFinite));
  if (cartesianPresent && !validRows(cartesian)) throw new Error('OPTIMADE Cartesian source positions are malformed.');
  if (fractionalPresent && !validRows(fractional)) throw new Error('OPTIMADE fractional source positions are malformed.');
  if (fractionalPresent && !hasUsableCell) throw new Error('OPTIMADE fractional positions cannot be bound without a usable source cell.');
  if (cartesianPresent && fractionalPresent) {
    for (let site = 0; site < symbols.length; site++) for (let axis = 0; axis < 3; axis++) {
      const fromFractional = fractional[site][0] * attributes.lattice_vectors[0][axis]
        + fractional[site][1] * attributes.lattice_vectors[1][axis]
        + fractional[site][2] * attributes.lattice_vectors[2][axis];
      const direct = cartesian[site][axis];
      const tolerance = dualCoordinateAbsoluteToleranceAngstrom + dualCoordinateRelativeTolerance * Math.max(Math.abs(direct), Math.abs(fromFractional));
      if (!Number.isFinite(fromFractional) || Math.abs(direct - fromFractional) > tolerance) {
        throw new Error('OPTIMADE Cartesian and fractional source positions contradict beyond the documented tolerance.');
      }
    }
  }
  const binding = {
    schema: 1, kind: 'crystaldeveloper.optimade-source-geometry-binding',
    parsedNumberPrecision: 'finite IEEE-754 numbers parsed from JSON; original decimal tokens and response bytes were not retained',
    coordinateUnits: 'angstrom',
    sourcePositionBasis: cartesianPresent ? 'cartesian' : 'fractional-transformed-by-source-lattice',
    sourceOrigin: { status: 'not-supplied-by-OPTIMADE-attributes' },
    translationHandling: { status: 'no-periodic-wrapping-or-translation-equivalence-applied', sourceImagesPreserved: true },
    orderedSites: symbols.map((element, index) => ({ index, element, speciesName: attributes.species_at_sites[index] })),
    sourceLatticeVectors: Array.isArray(attributes.lattice_vectors) && attributes.lattice_vectors.length === 3
      && attributes.lattice_vectors.every(row => Array.isArray(row) && row.length === 3 && row.every(Number.isFinite)) ? attributes.lattice_vectors : null,
    sourceLatticePresence: !Object.hasOwn(attributes, 'lattice_vectors') ? 'not-supplied'
      : Array.isArray(attributes.lattice_vectors) && attributes.lattice_vectors.length === 3
        && attributes.lattice_vectors.every(row => Array.isArray(row) && row.length === 3 && row.every(Number.isFinite)) ? 'supplied-valid' : 'supplied-malformed-or-unknown',
    periodicAxes: standardDimensionTypes(attributes.dimension_types) ? attributes.dimension_types.map(value => value === 1) : null,
    periodicAxesStatus: standardDimensionTypes(attributes.dimension_types) ? 'declared' : Object.hasOwn(attributes, 'dimension_types') ? 'malformed-or-unknown' : 'not-supplied',
    cartesianPositions: cartesianPresent ? cartesian : null,
    fractionalPositions: fractionalPresent ? fractional : null,
    fractionalPositionsStatus: fractionalPresent ? 'present-parsed-json-numbers' : 'not-supplied',
    dualRepresentationCheck: cartesianPresent && fractionalPresent
      ? { status: 'consistent-within-tolerance', purpose: 'intake-consistency-check-only', absoluteToleranceAngstrom: dualCoordinateAbsoluteToleranceAngstrom, relativeTolerance: dualCoordinateRelativeTolerance }
      : { status: 'single-representation-or-fractional-derived', purpose: 'intake-consistency-check-only', absoluteToleranceAngstrom: dualCoordinateAbsoluteToleranceAngstrom, relativeTolerance: dualCoordinateRelativeTolerance },
    displayTransform: { kind: 'normalized-xyz', units: 'angstrom', originShift: [0, 0, 0],
      formatter: 'toFixed(6) only when parsing that token returns the same JS number; otherwise String(number)' },
  };
  const bytes = new TextEncoder().encode(JSON.stringify(binding)).byteLength;
  return bytes <= sourceGeometryBindingMaxBytes
    ? { sourceGeometryBinding: binding, sourceGeometryBindingStatus: 'captured-parsed-source-values', sourceGeometryBindingBytes: bytes }
    : { sourceGeometryBindingStatus: 'omitted-over-metadata-bound', sourceGeometryBindingBytes: bytes, sourceGeometryBindingLimitBytes: sourceGeometryBindingMaxBytes };
}

function eligibleNomadServerFailure(provider, error) {
  return provider.id === 'optimade-nomad' && provider.entriesBase
    && error?.kind === 'temporarily-unavailable' && Number.isInteger(error.status) && error.status >= 500 && error.status <= 599
    && error.retryAfterMs == null && error.rateLimit == null;
}

function nomadGuiEntryUrl(id) {
  return `https://nomad-lab.eu/prod/v1/gui/search/entries/entry/id/${encodeURIComponent(id)}`;
}

function coordinateText(value) {
  if (Object.is(value, -0)) return '-0.000000';
  const fixed = value.toFixed(6);
  return Number(fixed) === value ? fixed : String(value);
}

function normalizedOptimadeStructure(provider, item, { retrievalUrl, sourceUrl = retrievalUrl, retrievalMode, license = provider.license,
  nativeEntryId = null, nativeUploadId = null, nativeMainfile = null, diagnoseMalformedCell = false } = {}) {
  const native = Boolean(nativeEntryId);
  if (!item?.id || !item?.attributes) throw new Error(`${provider.name}: no structure returned for this ID`);
  const attr = item.attributes;
  const lattice = attr.lattice_vectors;
  const dimensions = standardDimensionTypes(attr.dimension_types) ? attr.dimension_types : null;
  const completeLattice = Array.isArray(lattice) && lattice.length === 3 && [0, 1, 2].every(axis => {
    const row = lattice[axis];
    if (!Array.isArray(row) || row.length !== 3) return false;
    if ([0, 1, 2].every(i => Number.isFinite(row[i]))) return true;
    // Unknown dimensions do not establish periodicity or a contradiction.
    return dimensions?.[axis] !== 1 && [0, 1, 2].every(i => row[i] === null);
  });
  // Only the exact-entry inspector can return an explicit malformed-cell
  // diagnostic. A normal structure load must reject a malformed provider row.
  if (lattice != null && !completeLattice && !(native && diagnoseMalformedCell)) {
    throw new Error(`${provider.name}: structure has no valid 3×3 lattice_vectors`);
  }
  const finiteLattice = completeLattice && lattice.every(row => row.every(Number.isFinite));
  const hasUsableCell = finiteLattice && usableLattice(lattice);
  const cellUnavailable = finiteLattice ? 'the source lattice is singular or too degenerate for a usable cell'
    : lattice == null ? 'the source lattice is unavailable'
      : !completeLattice ? 'the source lattice has a malformed vector shape' : 'the source lattice contains unknown vector coordinates';
  const sites = attr.species_at_sites, species = attr.species;
  const maxSites = native ? nomadFallbackMaxSites : 100_000;
  if (!Array.isArray(sites) || !Array.isArray(species) || (native && sites.length < 1) || sites.length > maxSites) {
    throw new Error(`${provider.name}: structure has invalid or oversized site data`);
  }
  const symbolByName = new Map();
  for (const entry of species) {
    const symbols = entry?.chemical_symbols, concentration = entry?.concentration;
    const name = native ? (typeof entry?.name === 'string' ? entry.name : '') : entry?.name;
    if ((native && (!name || name.length > 64 || symbolByName.has(name))) || !Array.isArray(symbols) || symbols.length !== 1
      || !/^[A-Z][a-z]?$/u.test(symbols[0]) || !Array.isArray(concentration) || concentration.length !== 1 || concentration[0] !== 1) {
      throw new Error(`${provider.name}: disordered or non-element species cannot be represented as XYZ atoms`);
    }
    symbolByName.set(name, symbols[0]);
  }
  const fractional = attr.fractional_site_positions;
  const validFractional = Array.isArray(fractional) && fractional.length === sites.length
    && fractional.every(row => Array.isArray(row) && row.length === 3 && [0, 1, 2].every(i => Number.isFinite(row[i])));
  const positions = attr.cartesian_site_positions ?? (hasUsableCell && validFractional
    ? attr.fractional_site_positions.map(fractional => [0, 1, 2].map(axis => fractional[0] * lattice[0][axis] + fractional[1] * lattice[1][axis] + fractional[2] * lattice[2][axis]))
    : null);
  if (!Array.isArray(positions) || positions.length !== sites.length
    || positions.some(position => !Array.isArray(position) || position.length !== 3 || position.some(value => !Number.isFinite(value)))) {
    throw new Error(`${provider.name}: structure has invalid or missing ${native ? 'Cartesian ' : ''}atom positions`);
  }
  const symbols = sites.map(site => symbolByName.get(site));
  if (symbols.some(symbol => !symbol)) throw new Error(`${provider.name}: site references an unknown species`);
  const formula = String(attr.chemical_formula_descriptive ?? attr.chemical_formula_reduced ?? item.id).replace(/[\u0000-\u001f\u007f]/gu, ' ').slice(0, 120);
  const reducedFormula = String(attr.chemical_formula_reduced ?? formula).slice(0, 80);
  if (native) {
    const actualCounts = new Map();
    for (const symbol of symbols) actualCounts.set(symbol, (actualCounts.get(symbol) ?? 0) + 1);
    let divisor = 0;
    for (const count of actualCounts.values()) { let a = divisor, b = count; while (b) [a, b] = [b, a % b]; divisor = a; }
    const atomFormula = [...actualCounts].sort(([a], [b]) => a.localeCompare(b)).map(([symbol, count]) => `${symbol}${count / divisor === 1 ? '' : count / divisor}`).join('');
    if (!sameFormula(parseFormula(atomFormula), reducedFormula)) throw new Error(`${provider.name}: atom species do not match the returned reduced formula`);
    if (attr.nsites !== symbols.length) throw new Error(`${provider.name}: nsites does not match the returned atom frame`);
  }
  const comment = `CrystalDeveloper ${provider.name}; formula=${formula}; ${hasUsableCell ? `lattice=${JSON.stringify(lattice)}` : `provider-cell-unavailable: ${cellUnavailable}`}`;
  const data = `${symbols.length}\n${comment}\n${symbols.map((symbol, index) => `${symbol} ${positions[index].map(coordinateText).join(' ')}`).join('\n')}\n`;
  const metadata = { chemicalFormula: formula, spaceGroupITNumber: attr[provider.spaceGroupProperty ?? 'space_group_it_number'] ?? null,
    siteCount: symbols.length, coordinateUnits: 'angstrom', sourceFormat: native ? 'NOMAD Graph metadata.optimade' : 'OPTIMADE JSON', retrievalMode,
    dimensionTypes: standardDimensionTypes(attr.dimension_types) ? [...attr.dimension_types] : null,
    ...sourceDimensionTypesMetadata(attr),
    description: native
      ? `Structure geometry from NOMAD's public Entries API and an identity-matched Graph query for entry ${nativeEntryId}, upload ${nativeUploadId}. Cartesian positions${hasUsableCell ? ' and lattice vectors' : ''} are in angstroms; ${hasUsableCell ? 'source cell vectors are retained' : cellUnavailable}. Entry rights and source are linked below.`
      : (hasUsableCell ? 'Normalized XYZ from OPTIMADE JSON; parsed Cartesian numbers are preserved in the text, including coordinates derived from fractional positions. Source lattice vectors and units retained; XYZ is not the original provider JSON.'
        : `Cartesian atom coordinates from OPTIMADE JSON; ${cellUnavailable}, so periodic cell vectors are unavailable. This XYZ is not the original provider JSON.`),
    retrievedAt: new Date().toISOString() };
  Object.assign(metadata, sourceGeometryBinding(attr, symbols, positions, hasUsableCell));
  if (hasUsableCell) metadata.latticeVectors = lattice;
  else {
    metadata.providerCellStatus = 'unavailable'; metadata.geometryType = 'Cartesian atoms; provider cell unavailable';
    if (Object.hasOwn(attr, 'lattice_vectors')) {
      if (!(native && lattice != null && !completeLattice)) metadata.sourceLatticeVectors = lattice;
    } else metadata.sourceLatticeVectorsPresence = 'not-supplied';
    if (native && lattice != null && !completeLattice) metadata.sourceLatticeVectorsMalformed = true;
  }
  if (native) {
    metadata.chemicalFormulaReduced = reducedFormula;
    metadata.atomCount = symbols.length;
    // An omitted cell must remain valid JSON until the periodic eligibility check.
    if (hasUsableCell) {
      metadata.geometryUnits = 'angstrom';
      metadata.geometryType = 'source cell vectors supplied';
    }
    metadata.nativeFallback = true; metadata.nativeEntryId = nativeEntryId; metadata.nativeUploadId = nativeUploadId;
    metadata.nativeMainfile = nativeMainfile; metadata.nativeEntryEndpoint = provider.entriesBase + '/entries/query';
    metadata.nativeGraphEndpoint = provider.entriesBase + '/graph/query';
    metadata.sourceLicense = typeof license === 'string' && license !== 'Review entry metadata' ? license : null;
  }
  return { id: String(item.id), source: provider.id, title: `${provider.name} ${formula}`, format: 'xyz', data, metadata,
    sourceUrl, license: typeof license === 'string' && license.trim() ? license : 'Review entry metadata' };
}

async function searchNomadPublicEntries(provider, intent, { signal, fetchImpl, requireExactSingle = false } = {}) {
  const isFormula = intent.intent === 'formula';
  if (!isFormula && !(intent.intent === 'identifier' && typeof intent.recordId === 'string' && nomadEntryIdPattern.test(intent.recordId))) return [];
  const pageSize = isFormula ? 20 : 1;
  const query = isFormula ? { 'results.material.chemical_formula_reduced': intent.formula.canonical } : { entry_id: intent.recordId };
  const body = { owner: 'public', query, pagination: { page_size: pageSize, order_by: 'entry_id', order: 'asc' },
    required: { include: ['entry_id', 'upload_id', 'mainfile', 'results.material.chemical_formula_hill',
      'results.material.chemical_formula_reduced', 'results.material.elements'] } };
  const url = `${provider.entriesBase}/entries/query`;
  const json = await boundedJson(url, { source: provider.id, allowedOrigins: [new URL(provider.entriesBase).origin], signal, fetchImpl,
    timeoutMs: 12_000, maxBytes: 1_000_000, method: 'POST', headers: { 'content-type': 'application/json', accept: 'application/json' }, body: JSON.stringify(body) });
  const data = Array.isArray(json?.data) ? json.data : [];
  if (requireExactSingle && data.length !== 1) throw new Error('NOMAD public Entries query did not return exactly one record for the selected entry.');
  const hits = data.slice(0, pageSize);
  return hits.filter(hit => typeof hit?.entry_id === 'string' && nomadEntryIdPattern.test(hit.entry_id)
    && typeof hit?.upload_id === 'string' && hit.upload_id.length > 0 && hit.upload_id.length <= 128
    && (isFormula ? sameFormula(hit.results?.material?.chemical_formula_reduced ?? hit.results?.material?.chemical_formula_hill, intent.formula)
      : hit.entry_id === intent.recordId));
}

function nativeNomadSearchResult(provider, hit) {
  const material = hit.results?.material ?? {};
  const formula = typeof material.chemical_formula_hill === 'string' ? material.chemical_formula_hill : material.chemical_formula_reduced;
  const reducedFormula = typeof material.chemical_formula_reduced === 'string' ? material.chemical_formula_reduced : formula;
  return { id: hit.entry_id, source: provider.id, title: `NOMAD public entry ${formula ?? hit.entry_id}`, format: 'xyz',
    sourceUrl: nomadGuiEntryUrl(hit.entry_id), license: 'Review entry metadata',
    metadata: { chemicalFormula: formula ?? null, reducedFormula: reducedFormula ?? null, siteCount: Number.isInteger(material.nsites) ? material.nsites : null,
      uploadId: hit.upload_id, mainfile: typeof hit.mainfile === 'string' ? hit.mainfile.slice(0, 240) : null,
      retrievalMode: 'NOMAD public Entries API search; geometry loads through exact-entry Graph metadata.optimade',
      description: 'Public NOMAD Entry search result. The viewer will request geometry only from a Graph response bound to this exact entry and upload.' } };
}

async function loadNomadGraphOptimade(provider, cached, { signal, fetchImpl, diagnoseMalformedCell = false } = {}) {
  if (!cached || !nomadEntryIdPattern.test(cached.entryId) || typeof cached.uploadId !== 'string' || !cached.uploadId) {
    throw new Error('NOMAD fallback entry identity is missing or invalid; search again to refresh the result.');
  }
  const graphUrl = `${provider.entriesBase}/graph/query`;
  const plain = { m_request: { directive: 'plain' } };
  const body = { entries: { [cached.entryId]: { archive: { metadata: {
    entry_id: plain, upload_id: plain, license: plain,
    optimade: { chemical_formula_reduced: plain, chemical_formula_descriptive: plain, nsites: plain,
      lattice_vectors: plain, dimension_types: plain, cartesian_site_positions: plain, species_at_sites: plain, species: plain },
  } } } } };
  const response = await boundedJson(graphUrl, { source: provider.id, allowedOrigins: [new URL(provider.entriesBase).origin], signal, fetchImpl,
    timeoutMs: 12_000, maxBytes: 8 * 1024 * 1024, method: 'POST', headers: { 'content-type': 'application/json', accept: 'application/json' }, body: JSON.stringify(body) });
  const entries = response?.entries, archive = entries?.[cached.entryId]?.archive;
  if (!entries || Object.keys(entries).length !== 1 || archive?.metadata?.entry_id !== cached.entryId || archive?.metadata?.upload_id !== cached.uploadId) {
    throw new Error('NOMAD Graph response did not match the selected entry and upload identity');
  }
  const attr = archive.metadata.optimade;
  if (!attr || !sameFormula(attr.chemical_formula_reduced, cached.reducedFormula)) {
    throw new Error('NOMAD Graph OPTIMADE formula did not match the selected search result');
  }
  const license = typeof archive.metadata.license === 'string' && archive.metadata.license.trim() ? archive.metadata.license.trim().slice(0, 240) : 'Review entry metadata';
  return normalizedOptimadeStructure(provider, { id: cached.entryId, attributes: attr }, {
    retrievalUrl: graphUrl, sourceUrl: nomadGuiEntryUrl(cached.entryId), retrievalMode: 'NOMAD public Entries API + exact-entry Graph metadata.optimade',
    license, nativeEntryId: cached.entryId, nativeUploadId: cached.uploadId, nativeMainfile: cached.mainfile, diagnoseMalformedCell,
  });
}

export function createOptimadeClient(provider) {
  if (!provider || !Object.values(optimadeProviders).some((known) => known === provider)) throw new TypeError('OPTIMADE provider must be selected from the built-in allowlist');
  const origin = new URL(provider.base).origin;
  const searchedRecords = new Map();
  const nativeRecords = new Map();
  const rememberNativeRecord = (hit, formula = null) => {
    const now = Date.now();
    for (const [id, cached] of nativeRecords) if (cached.expiresAt <= now) nativeRecords.delete(id);
    nativeRecords.delete(hit.entry_id);
    nativeRecords.set(hit.entry_id, { entryId: hit.entry_id, uploadId: hit.upload_id,
      mainfile: typeof hit.mainfile === 'string' ? hit.mainfile.slice(0, 240) : null,
      reducedFormula: formula ?? hit.results?.material?.chemical_formula_reduced ?? hit.results?.material?.chemical_formula_hill ?? null,
      expiresAt: now + nomadFallbackCacheMs });
    while (nativeRecords.size > nomadFallbackCacheLimit) nativeRecords.delete(nativeRecords.keys().next().value);
  };
  return {
    async searchPublicNomadFormula(input, { signal, fetchImpl } = {}) {
      const formula = parseFormula(input);
      if (provider.id !== 'optimade-nomad' || !provider.entriesBase || !formula) {
        throw new TypeError('Public NOMAD formula search requires a valid chemical formula.');
      }
      if (signal?.aborted) throw signal.reason ?? new DOMException('The search was cancelled.', 'AbortError');
      const hits = await searchNomadPublicEntries(provider, { intent: 'formula', formula }, { signal, fetchImpl });
      if (signal?.aborted) throw signal.reason ?? new DOMException('The search was cancelled.', 'AbortError');
      return hits.map(hit => nativeNomadSearchResult(provider, hit));
    },
    async searchPublicNomadEntry(id, { signal, fetchImpl } = {}) {
      if (provider.id !== 'optimade-nomad' || !provider.entriesBase || typeof id !== 'string' || !nomadEntryIdPattern.test(id))
        throw new TypeError('Public NOMAD lookup requires an exact entry ID.');
      const hits = await searchNomadPublicEntries(provider, { intent: 'identifier', recordId: id }, { signal, fetchImpl, requireExactSingle: true });
      if (signal?.aborted) throw signal.reason ?? new DOMException('The search was cancelled.', 'AbortError');
      return hits.map(hit => nativeNomadSearchResult(provider, hit));
    },
    async loadSelectedNomadEntry(id, expectedFormula, { signal, fetchImpl, expectedUploadId } = {}) {
      if (provider.id !== 'optimade-nomad' || !provider.entriesBase || typeof id !== 'string' || !nomadEntryIdPattern.test(id)) {
        throw new TypeError('Selected-entry loading requires an exact NOMAD public entry ID.');
      }
      if (signal?.aborted) throw signal.reason ?? new DOMException('The selected NOMAD retrieval was cancelled.', 'AbortError');
      if (expectedUploadId !== undefined && (typeof expectedUploadId !== 'string' || !expectedUploadId.length || expectedUploadId.length > 128)) {
        throw new TypeError('The selected NOMAD upload identity is invalid.');
      }
      const expected = typeof expectedFormula === 'string' && expectedFormula.trim() ? parseFormula(expectedFormula) : null;
      if (expectedFormula != null && !expected) throw new Error('The selected search result has an invalid provider formula.');
      const hits = await searchNomadPublicEntries(provider, { intent: 'identifier', recordId: id }, { signal, fetchImpl, requireExactSingle: true });
      if (signal?.aborted) throw signal.reason ?? new DOMException('The selected NOMAD retrieval was cancelled.', 'AbortError');
      if (hits.length !== 1 || hits[0].entry_id !== id) throw new Error('NOMAD public Entries query did not confirm the selected entry identity.');
      if (expectedUploadId !== undefined && hits[0].upload_id !== expectedUploadId) {
        throw new Error('NOMAD public Entry upload did not match the selected search result.');
      }
      const hitFormula = hits[0].results?.material?.chemical_formula_reduced ?? hits[0].results?.material?.chemical_formula_hill;
      if (expected && !sameFormula(hitFormula, expected)) throw new Error('NOMAD public Entry formula did not match the selected search result.');
      const cached = { entryId: hits[0].entry_id, uploadId: hits[0].upload_id,
        mainfile: typeof hits[0].mainfile === 'string' ? hits[0].mainfile.slice(0, 240) : null,
        reducedFormula: hitFormula };
      const loaded = await loadNomadGraphOptimade(provider, cached, { signal, fetchImpl, diagnoseMalformedCell: true });
      if (signal?.aborted) throw signal.reason ?? new DOMException('The selected NOMAD retrieval was cancelled.', 'AbortError');
      return loaded;
    },
    async search(query, { signal, fetchImpl } = {}) {
      const intent = typeof query === 'object' && query?.intent ? query : resolveQuery(query);
      if (intent.intent !== 'formula' && intent.intent !== 'phase' && intent.intent !== 'identifier') return [];
      const term = queryText(intent.text);
      const url = new URL(structuresUrl(provider));
      url.searchParams.set('filter', compositionFilter(intent, provider));
      url.searchParams.set('page_limit', '30');
      const responseFields = ['chemical_formula_descriptive', 'chemical_formula_reduced', 'nsites', 'lattice_vectors'];
      if (intent.intent === 'phase') responseFields.push(provider.spaceGroupProperty ?? 'space_group_it_number', 'species_at_sites', 'species', 'cartesian_site_positions');
      else if (provider.searchStructureFields) responseFields.push('species_at_sites', 'species', 'cartesian_site_positions');
      url.searchParams.set('response_fields', responseFields.join(','));
      let json;
      try {
        json = await boundedJson(url.href, { source: sourceFor(provider), allowedOrigins: [origin], signal, fetchImpl, maxBytes: 1_000_000 });
      } catch (error) {
        if (signal?.aborted || (intent.intent !== 'formula' && intent.intent !== 'identifier') || !eligibleNomadServerFailure(provider, error)) throw error;
        const hits = await searchNomadPublicEntries(provider, intent, { signal, fetchImpl });
        if (!hits.length) throw new DataSourceError(provider.id, `OPTIMADE returned HTTP ${error.status}; the public Entries API returned no exact matching records`, { kind: 'temporarily-unavailable', status: error.status, cause: error });
        const nativeHits = hits.slice(0, intent.intent === 'formula' ? 20 : 1);
        for (const hit of nativeHits) rememberNativeRecord(hit, intent.intent === 'formula' ? intent.formula.canonical : null);
        return nativeHits.map(hit => nativeNomadSearchResult(provider, hit));
      }
      const rows = (json?.data ?? []).slice(0, 30).filter((item) => typeof item?.id === 'string');
      if (provider.searchStructureFields) {
        const now = Date.now();
        for (const [id, cached] of searchedRecords) if (cached.expiresAt <= now) searchedRecords.delete(id);
        for (const item of rows) if (item?.attributes?.cartesian_site_positions && item?.attributes?.species_at_sites && item?.attributes?.species) {
          searchedRecords.delete(item.id);
          searchedRecords.set(item.id, { item, url: url.href, expiresAt: now + 120_000 });
          while (searchedRecords.size > 20) searchedRecords.delete(searchedRecords.keys().next().value);
        }
      }
      return rows.flatMap((item) => {
        if (intent.intent === 'identifier' && item.id !== String(intent.recordId ?? intent.numericId)) return [];
        const attr = item.attributes ?? {};
        const formula = attr.chemical_formula_reduced ?? attr.chemical_formula_descriptive;
        if (intent.intent === 'formula' && !sameFormula(formula, intent.formula)) return [];
        if (intent.intent === 'phase' && !sameFormula(formula, intent.phase.formula)) return [];
        const result = itemResult(provider, item);
        if (intent.intent === 'phase') {
          const spaceGroupProperty = provider.spaceGroupProperty ?? 'space_group_it_number';
          const spaceGroup = attr[spaceGroupProperty];
          if (spaceGroup !== intent.phase.spaceGroupITNumber || !hasPhaseIdentity(attr, intent.phase, spaceGroup)) return [];
          result.title = `${provider.name} ${formula} · ${intent.phase.phase}`;
          result.metadata.phaseIdentity = intent.phase.phase;
          result.metadata.spaceGroupITNumber = spaceGroup;
          result.metadata.structureIdentity = `space group ${intent.phase.spaceGroupITNumber}, elemental carbon, checked coordination and bond angles for ${intent.phase.phase}`;
        }
        return [result];
      }).slice(0, 20);
    },
    async load(id, { signal, fetchImpl } = {}) {
      const key = queryText(String(id), 'OPTIMADE structure ID', 160);
      if (provider.id === 'optimade-nomad' && provider.entriesBase) {
        const cachedNative = nativeRecords.get(key);
        if (cachedNative && cachedNative.expiresAt > Date.now()) return loadNomadGraphOptimade(provider, cachedNative, { signal, fetchImpl });
      }
      const responseFields = ['chemical_formula_descriptive', 'chemical_formula_reduced', 'nsites', 'lattice_vectors', 'dimension_types', 'cartesian_site_positions', 'species_at_sites', 'species'];
      if (provider.spaceGroupProperty) responseFields.push(provider.spaceGroupProperty);
      let item, retrievalUrl, retrievalMode;
      const cached = provider.searchStructureFields ? searchedRecords.get(key) : null;
      if (cached && cached.expiresAt > Date.now()) {
        item = cached.item;
        retrievalUrl = cached.url;
        retrievalMode = 'formula-search-response-cache';
      } else if (provider.filteredRecordLoad) {
        const url = new URL(structuresUrl(provider));
        url.searchParams.set('filter', `id="${key.replaceAll('"', '\\"')}"`);
        url.searchParams.set('page_limit', '1');
        url.searchParams.set('response_fields', responseFields.join(','));
        let json;
        try {
          json = await boundedJson(url.href, { source: sourceFor(provider), allowedOrigins: [origin], signal, fetchImpl, maxBytes: 1_000_000 });
        } catch (error) {
          if (signal?.aborted || !eligibleNomadServerFailure(provider, error)) throw error;
          const hits = await searchNomadPublicEntries(provider, { intent: 'identifier', recordId: key }, { signal, fetchImpl });
          const hit = hits.find(candidate => candidate.entry_id === key);
          if (!hit) throw new DataSourceError(provider.id, `OPTIMADE returned HTTP ${error.status}; the public Entries API did not confirm this exact entry`, { kind: 'temporarily-unavailable', status: error.status, cause: error });
          rememberNativeRecord(hit);
          return loadNomadGraphOptimade(provider, nativeRecords.get(key), { signal, fetchImpl });
        }
        item = (json?.data ?? []).find((record) => record?.id === key);
        retrievalUrl = url.href;
        retrievalMode = 'exact-id-filter';
      } else {
        const url = new URL(`${provider.base}/v1/structures/${encodeURIComponent(key)}${provider.trailingSlash ? '/' : ''}`);
        url.searchParams.set('response_fields', responseFields.join(','));
        let json;
        try {
          json = await boundedJson(url.href, { source: sourceFor(provider), allowedOrigins: [origin], signal, fetchImpl, maxBytes: 8 * 1024 * 1024 });
        } catch (error) {
          if (signal?.aborted || !eligibleNomadServerFailure(provider, error)) throw error;
          const hits = await searchNomadPublicEntries(provider, { intent: 'identifier', recordId: key }, { signal, fetchImpl });
          const hit = hits.find(candidate => candidate.entry_id === key);
          if (!hit) throw new DataSourceError(provider.id, `OPTIMADE returned HTTP ${error.status}; the public Entries API did not confirm this exact entry`, { kind: 'temporarily-unavailable', status: error.status, cause: error });
          rememberNativeRecord(hit);
          return loadNomadGraphOptimade(provider, nativeRecords.get(key), { signal, fetchImpl });
        }
        item = Array.isArray(json?.data) ? json.data[0] : json?.data;
        retrievalUrl = url.href;
        retrievalMode = 'record-endpoint';
      }
      if (!item?.id || !item?.attributes) throw new Error(`${provider.name}: no structure returned for this ID`);
      if (item.id !== key) throw new Error(`${provider.name}: returned structure ID did not match the requested ID`);
      return normalizedOptimadeStructure(provider, item, { retrievalUrl, retrievalMode });
    },
  };
}

function usableLattice(lattice) {
  const [a, b, c] = lattice;
  const determinant = a[0] * (b[1] * c[2] - b[2] * c[1]) - a[1] * (b[0] * c[2] - b[2] * c[0]) + a[2] * (b[0] * c[1] - b[1] * c[0]);
  const scale = Math.max(...lattice.map((row) => Math.hypot(...row)));
  return Number.isFinite(determinant) && scale > 0 && Math.abs(determinant) >= Math.max(1e-8, 1e-12 * scale ** 3);
}

function hasPhaseIdentity(attr, phase, spaceGroup) {
  const neighborCount = phase.phase === 'diamond' ? 4 : phase.phase === 'graphite' ? 3 : 0;
  const idealCosine = phase.phase === 'diamond' ? -1 / 3 : -1 / 2;
  if (!neighborCount || Number(attr.nsites) < 2 || Number(attr.nsites) > 64 || spaceGroup !== phase.spaceGroupITNumber) return false;
  const sites = attr.species_at_sites;
  const species = attr.species;
  if (!Array.isArray(sites) || !Array.isArray(species) || sites.length !== Number(attr.nsites)) return false;
  const elements = new Map();
  for (const item of species) {
    if (!Array.isArray(item?.chemical_symbols) || item.chemical_symbols.length !== 1 || item.chemical_symbols[0] !== 'C' || !Array.isArray(item.concentration) || item.concentration.length !== 1 || item.concentration[0] !== 1) return false;
    elements.set(item.name, 'C');
  }
  if (sites.some((site) => elements.get(site) !== 'C')) return false;
  const lattice = attr.lattice_vectors;
  if (!Array.isArray(lattice) || lattice.length !== 3 || lattice.some((row) => !Array.isArray(row) || row.length !== 3 || row.some((v) => !Number.isFinite(v)))) return false;
  let points = attr.cartesian_site_positions;
  if (!Array.isArray(points) && Array.isArray(attr.fractional_site_positions)) points = attr.fractional_site_positions.map((f) => [0, 1, 2].map((axis) => f[0] * lattice[0][axis] + f[1] * lattice[1][axis] + f[2] * lattice[2][axis]));
  if (!Array.isArray(points) || points.length !== sites.length || points.some((p) => !Array.isArray(p) || p.length !== 3 || p.some((n) => !Number.isFinite(n)))) return false;
  const distances = points.map((point, i) => {
    const found = [];
    for (let j = 0; j < points.length; j++) for (let a = -1; a <= 1; a++) for (let b = -1; b <= 1; b++) for (let c = -1; c <= 1; c++) {
      if (i === j && a === 0 && b === 0 && c === 0) continue;
      const delta = [0, 1, 2].map((axis) => points[j][axis] + a * lattice[0][axis] + b * lattice[1][axis] + c * lattice[2][axis] - point[axis]);
      const distance = Math.hypot(...delta);
      if (distance > 1e-6) found.push({ distance, delta });
    }
    found.sort((x, y) => x.distance - y.distance);
    if (found.length <= neighborCount) return null;
    return found;
  });
  return distances.every((nearest) => {
    if (!nearest || nearest[neighborCount - 1].distance / nearest[0].distance >= 1.08 || nearest[neighborCount].distance / nearest[neighborCount - 1].distance <= 1.1) return false;
    for (let i = 0; i < neighborCount; i++) for (let j = i + 1; j < neighborCount; j++) {
      const left = nearest[i].delta, right = nearest[j].delta;
      const cosine = (left[0] * right[0] + left[1] * right[1] + left[2] * right[2]) / (nearest[i].distance * nearest[j].distance);
      if (Math.abs(cosine - idealCosine) > 0.15) return false;
    }
    return true;
  });
}
