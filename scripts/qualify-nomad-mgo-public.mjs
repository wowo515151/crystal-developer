import { searchNomadPeriodicData, inspectNomadPeriodicData } from '../packages/sdk/src/nomad-periodic-data.mjs';
import { pathToFileURL } from 'node:url';

// One public MgO cohort. The transport permits only the maintained Entries/Graph reads.
export async function qualifyNomadMgOPublic(transport = globalThis.fetch) {
  const requests = [], selected = new Set(), records = [];
  let phase = 'search', initial = true;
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
    const response = await transport(url, init); item.status = response.status;
    return response;
  };
  try {
    const search = await searchNomadPeriodicData({ formula: 'MgO' }, { fetchImpl: guarded });
    const ids = search.results.map(row => row.id).sort().slice(0, 2);
    for (const id of ids) selected.add(id);
    phase = 'inspect';
    for (const id of ids) {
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
    return { status: 'stopped', phase, failure: typeof error?.status === 'number' ? 'HTTP_' + error.status
      : typeof error?.kind === 'string' ? error.kind : 'VALIDATION_OR_TRANSPORT_FAILURE', records, requests,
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
