import { searchNomadPeriodicData, inspectNomadPeriodicData, NomadPeriodicCellError } from '../packages/sdk/src/nomad-periodic-data.mjs';
import { createHash } from 'node:crypto';
import { pathToFileURL } from 'node:url';

const supportedInput = Object.freeze({ id: '-0PErIpuBxg6lWmUYMB9KfppzNF5', uploadId: 'JhbxQD1lRlKWk6RvU779Lg',
  expectedDataSHA256: '1b576d29992828dba4921b4f307ab4e2b781c96617a55e86258203a26b250cb4',
  expectedSiteCount: 2, expectedDimensionTypes: Object.freeze([1, 1, 1]), expectedCoordinateUnits: 'angstrom' });
const digest = value => createHash('sha256').update(value, 'utf8').digest('hex');

// Match only known first-party validation messages. Never serialize provider
// exceptions, raw upload names, response details or unrecognized error codes.
const checks = new Map([
  ['NOMAD Graph response did not match the selected entry and upload identity', 'GRAPH_IDENTITY'],
  ['NOMAD Graph OPTIMADE formula did not match the selected search result', 'GRAPH_FORMULA'],
  ['NOMAD: structure has no valid 3×3 lattice_vectors', 'LATTICE_MALFORMED'],
  ['NOMAD: structure has invalid or oversized site data', 'GRAPH_SITE_ARRAYS'],
  ['NOMAD: disordered or non-element species cannot be represented as XYZ atoms', 'GRAPH_SPECIES'],
  ['NOMAD: structure has invalid or missing Cartesian atom positions', 'GRAPH_POSITIONS'],
  ['NOMAD: site references an unknown species', 'GRAPH_SITE_LABEL'],
  ['NOMAD: atom species do not match the returned reduced formula', 'GRAPH_STOICHIOMETRY'],
  ['NOMAD: nsites does not match the returned atom frame', 'GRAPH_SITE_COUNT'],
  ['NOMAD public Entries query did not return exactly one record for the selected entry.', 'ENTRY_CARDINALITY'],
  ['NOMAD public Entries query did not confirm the selected entry identity.', 'ENTRY_IDENTITY'],
  ['NOMAD public Entry upload did not match the selected search result.', 'ENTRY_UPLOAD'],
  ['NOMAD public Entry formula did not match the selected search result.', 'ENTRY_FORMULA'],
  ['Selected NOMAD structure lacks bounded cell, units, or site count.', 'NORMALIZED_CELL'],
  ['Normalized geometry did not produce a bounded display-only site set.', 'NORMALIZED_GEOMETRY'],
  ['NOMAD search returned an invalid structure identity.', 'SEARCH_IDENTITY'],
  ['Selected item is not a bounded NOMAD normalized structure record.', 'NORMALIZED_RECORD'],
  ['SCOPE_DENIED', 'SCOPE_DENIED']
]);
function failureCode(error) {
  if (error instanceof NomadPeriodicCellError && ['LATTICE_OMITTED','LATTICE_NULL','LATTICE_MALFORMED','LATTICE_UNUSABLE'].includes(error.reason))
    return error.reason;
  if (Number.isInteger(error?.status) && error.status >= 400 && error.status <= 599) return 'HTTP_' + error.status;
  if (['network','aborted','timeout','invalid-response','response-too-large','invalid-request',
    'unavailable','access-denied','rate-limit','authentication','not-found'].includes(error?.kind)) return error.kind;
  if (['RIGHTS_CONFLICT','RESOURCE_LIMIT','CANCELLED','VALIDATION_FAILED'].includes(error?.code)) return error.code;
  return checks.get(error?.message) ?? 'UNCLASSIFIED';
}

// One public MgO cohort. The transport permits only the maintained Entries/Graph reads.
export async function qualifyNomadMgOPublic(transport = globalThis.fetch, control = supportedInput) {
  const requests = [], selected = new Set(), records = [];
  let supportedControl = { status: 'unverified' };
  let phase = 'supported-control', initial = true, selectionOrdinal = 0;
  const guarded = async (url, init) => {
    const u = new URL(url), body = JSON.parse(init.body);
    const entries = u.pathname === '/prod/v1/api/v1/entries/query';
    const graph = u.pathname === '/prod/v1/api/v1/graph/query';
    if (u.origin !== 'https://nomad-lab.eu' || u.search || u.hash || u.username || u.password
      || init.method !== 'POST' || init.credentials !== 'omit' || init.redirect !== 'error'
      || requests.length >= 7 || (!entries && !graph)) throw Error('SCOPE_DENIED');
    const requestedId = body.query?.entry_id;
    if (entries && (body.owner !== 'public' || (requestedId === control.id
      ? body.pagination?.page_size !== 1
      : requestedId === undefined
        ? initial || body.query?.['results.material.chemical_formula_reduced'] !== 'MgO' || body.pagination?.page_size !== 20
        : !selected.has(requestedId) || body.pagination?.page_size !== 1))) throw Error('SCOPE_DENIED');
    if (graph && (Object.keys(body.entries ?? {}).length !== 1
      || !new Set([control.id, ...selected]).has(Object.keys(body.entries)[0]))) throw Error('SCOPE_DENIED');
    const item = { route: entries ? 'public-entries-query' : 'exact-entry-graph', status: null };
    requests.push(item); initial = false;
    const response = await transport(url, init);
    if (!Number.isInteger(response.status) || response.status < 100 || response.status > 599) throw Error('SCOPE_DENIED');
    item.status = response.status;
    return response;
  };
  try {
    if (!control || !/^[A-Za-z0-9_-]{20,40}$/u.test(control.id) || typeof control.uploadId !== 'string'
      || !control.uploadId.length || control.uploadId.length > 128 || !/^[0-9a-f]{64}$/u.test(control.expectedDataSHA256)
      || !Number.isSafeInteger(control.expectedSiteCount) || !Array.isArray(control.expectedDimensionTypes)
      || control.expectedDimensionTypes.length !== 3 || control.expectedDimensionTypes.some(value => value !== 1)
      || control.expectedCoordinateUnits !== 'angstrom') throw Error('SCOPE_DENIED');
    const supported = await inspectNomadPeriodicData({ query: { id: control.id }, id: control.id }, { fetchImpl: guarded });
    const supportedMeta = supported.record.metadata;
    if (supportedMeta.nativeUploadId !== control.uploadId || supported.eligibility.periodic3D !== true
      || supported.normalizedXYZSHA256 !== control.expectedDataSHA256 || supportedMeta.siteCount !== control.expectedSiteCount
      || supportedMeta.coordinateUnits !== control.expectedCoordinateUnits
      || JSON.stringify(supportedMeta.dimensionTypes) !== JSON.stringify(control.expectedDimensionTypes)) {
      supportedControl = { status: 'failed', entrySHA256: digest(control.id), uploadSHA256: digest(control.uploadId) };
      return { status: 'stopped', phase, failure: 'SUPPORTED_CONTROL_MISMATCH', records, requests,
        supportedControl,
        scientificQualification: false, executionAuthority: false };
    }
    supportedControl = { status: 'verified', entrySHA256: digest(control.id), uploadSHA256: digest(control.uploadId),
      coordinateUnits: supportedMeta.coordinateUnits, siteCount: supportedMeta.siteCount,
      dimensionTypes: supportedMeta.dimensionTypes, latticeSHA256: digest(JSON.stringify(supportedMeta.latticeVectors)),
      dataSHA256: supported.normalizedXYZSHA256,
      provenance: 'matches retained hosted NOMAD source receipt; independent rights and physical accuracy unverified' };
    phase = 'search';
    const search = await searchNomadPeriodicData({ formula: 'MgO' }, { fetchImpl: guarded });
    const ids = search.results.map(row => row.id).filter(id => id !== control.id).sort().slice(0, 1);
    if (search.results.length === 0) return { status: 'stopped', phase, failure: 'EMPTY_PUBLIC_PAGE', records, requests, supportedControl,
      scientificQualification: false, executionAuthority: false };
    if (ids.length === 0) return { status: 'stopped', phase, failure: 'CONTROL_ONLY_PAGE', records, requests, supportedControl,
      scientificQualification: false, executionAuthority: false };
    for (const id of ids) selected.add(id);
    phase = 'inspect';
    for (const id of ids) {
      selectionOrdinal++;
      const result = await inspectNomadPeriodicData({ query: { id }, id }, { fetchImpl: guarded });
      const meta = result.record.metadata, eligible = result.eligibility;
      if (!eligible.sourceDeclaredRightsEligible) {
        records.push({ entrySHA256: digest(id), uploadSHA256: digest(meta.nativeUploadId),
          status: 'rights-unconfirmed', independentRightsVerified: false });
        return { status: 'stopped', phase, failure: 'RIGHTS_UNCONFIRMED', selectedIdsSHA256: ids.map(digest), records, requests,
          supportedControl,
          scientificQualification: false, executionAuthority: false };
      }
      records.push({ id, uploadId: meta.nativeUploadId,
        status: eligible.periodic3D ? 'source-declared-periodic' : 'periodicity-unconfirmed',
        sourceDeclaredLicenseEligible: eligible.sourceDeclaredRightsEligible, independentRightsVerified: false, attribution: 'NOMAD',
        retrievedAt: meta.retrievedAt, siteCount: meta.siteCount, dimensionTypes: meta.dimensionTypes,
        coordinateUnits: meta.coordinateUnits, normalizedXYZSHA256: result.normalizedXYZSHA256,
        hashScope: result.hashScope, sourceVersion: null, apiVersion: 'v1', rawBodyRetained: false });
    }
    return { status: 'completed', formula: 'MgO', selectionRule: 'first lexical MgO ID distinct from the retained control on the first public page (maximum 20)',
      supportedControl, selectedIdsSHA256: ids.map(digest), records: records.map(({ id, uploadId, ...safe }) => ({
        ...safe, entrySHA256: digest(id), uploadSHA256: digest(uploadId)
      })), requests, scientificQualification: false, executionAuthority: false };
  } catch (error) {
    return { status: 'stopped', phase, selectionOrdinal, failure: failureCode(error), records, requests,
      supportedControl,
      ...(error instanceof NomadPeriodicCellError ? { diagnostic: error.diagnostic } : {}),
      scientificQualification: false, executionAuthority: false };
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  if (process.env.GITHUB_ACTIONS !== 'true' || process.env.EXPECTED_SHA !== process.env.GITHUB_SHA
    || !/^[0-9a-f]{40}$/u.test(process.env.EXPECTED_SHA ?? '')) throw Error('HOSTED_EXACT_SHA_REQUIRED');
  const result = await qualifyNomadMgOPublic();
  console.log('NOMAD_PUBLIC_RESULT=' + JSON.stringify(result));
  if (result.status !== 'completed') process.exitCode = 1;
}
