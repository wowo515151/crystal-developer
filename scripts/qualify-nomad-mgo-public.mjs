import { searchNomadPeriodicData, inspectNomadPeriodicData, NomadPeriodicCellError } from '../packages/sdk/src/nomad-periodic-data.mjs';
import { pathToFileURL } from 'node:url';

// Match only known first-party validation messages. Never serialize provider
// exceptions, raw upload names, response details or unrecognized error codes.
const checks = new Map([
  ['NOMAD Graph response did not match the selected entry and upload identity', 'GRAPH_IDENTITY'],
  ['NOMAD Graph OPTIMADE formula did not match the selected search result', 'GRAPH_FORMULA'],
  ['NOMAD: structure has no valid 3×3 lattice_vectors', 'GRAPH_LATTICE'],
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
  if (error instanceof NomadPeriodicCellError && ['LATTICE_OMITTED','LATTICE_NULL','LATTICE_UNUSABLE'].includes(error.reason))
    return error.reason;
  if (Number.isInteger(error?.status) && error.status >= 400 && error.status <= 599) return 'HTTP_' + error.status;
  if (['network','aborted','timeout','invalid-response','response-too-large','invalid-request',
    'unavailable','access-denied','rate-limit','authentication','not-found'].includes(error?.kind)) return error.kind;
  if (['RIGHTS_CONFLICT','RESOURCE_LIMIT','CANCELLED','VALIDATION_FAILED'].includes(error?.code)) return error.code;
  return checks.get(error?.message) ?? 'UNCLASSIFIED';
}

// One public MgO cohort. The transport permits only the maintained Entries/Graph reads.
export async function qualifyNomadMgOPublic(transport = globalThis.fetch) {
  const requests = [], selected = new Set(), records = [];
  let phase = 'search', initial = true, selectionOrdinal = 0;
  const guarded = async (url, init) => {
    const u = new URL(url), body = JSON.parse(init.body);
    const entries = u.pathname === '/prod/v1/api/v1/entries/query';
    const graph = u.pathname === '/prod/v1/api/v1/graph/query';
    if (u.origin !== 'https://nomad-lab.eu' || u.search || u.hash || u.username || u.password
      || init.method !== 'POST' || init.credentials !== 'omit' || init.redirect !== 'error'
      || requests.length >= 7 || (!entries && !graph)) throw Error('SCOPE_DENIED');
    if (entries && (body.owner !== 'public' || (initial
      ? body.query?.['results.material.chemical_formula_reduced'] !== 'MgO' || body.pagination?.page_size !== 20
      : !selected.has(body.query?.entry_id) || body.pagination?.page_size !== 1))) throw Error('SCOPE_DENIED');
    if (graph && (initial || Object.keys(body.entries ?? {}).length !== 1 || !selected.has(Object.keys(body.entries)[0]))) throw Error('SCOPE_DENIED');
    const item = { route: entries ? 'public-entries-query' : 'exact-entry-graph', status: null };
    requests.push(item); initial = false;
    const response = await transport(url, init);
    if (!Number.isInteger(response.status) || response.status < 100 || response.status > 599) throw Error('SCOPE_DENIED');
    item.status = response.status;
    return response;
  };
  try {
    const search = await searchNomadPeriodicData({ formula: 'MgO' }, { fetchImpl: guarded });
    const ids = search.results.map(row => row.id).sort().slice(0, 2);
    if (ids.length === 0) return { status: 'stopped', phase, failure: 'EMPTY_PUBLIC_PAGE', records, requests,
      scientificQualification: false, executionAuthority: false };
    for (const id of ids) selected.add(id);
    phase = 'inspect';
    for (const id of ids) {
      selectionOrdinal++;
      const result = await inspectNomadPeriodicData({ query: { id }, id }, { fetchImpl: guarded });
      const meta = result.record.metadata, eligible = result.eligibility;
      if (!eligible.sourceDeclaredRightsEligible) {
        records.push({ id, status: 'rights-unconfirmed', independentRightsVerified: false });
        return { status: 'stopped', phase, failure: 'RIGHTS_UNCONFIRMED', selectedIds: ids, records, requests,
          scientificQualification: false, executionAuthority: false };
      }
      records.push({ id, uploadId: meta.nativeUploadId, sourceUrl: result.sourceUrl,
        status: eligible.periodic3D ? 'source-declared-periodic' : 'periodicity-unconfirmed',
        declaredLicense: meta.sourceLicense, independentRightsVerified: false, attribution: 'NOMAD',
        retrievedAt: meta.retrievedAt, siteCount: meta.siteCount, dimensionTypes: meta.dimensionTypes,
        coordinateUnits: meta.coordinateUnits, normalizedXYZSHA256: result.normalizedXYZSHA256,
        hashScope: result.hashScope, sourceVersion: null, apiVersion: 'v1', rawBodyRetained: false });
    }
    return { status: 'completed', formula: 'MgO', selectionRule: 'first two distinct IDs in lexical order of first public page (maximum 20)',
      selectedIds: ids, records, requests, scientificQualification: false, executionAuthority: false };
  } catch (error) {
    return { status: 'stopped', phase, selectionOrdinal, failure: failureCode(error), records, requests,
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
