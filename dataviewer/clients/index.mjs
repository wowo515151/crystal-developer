import * as pubchem from './pubchem.mjs';
import * as rcsb from './rcsb.mjs';
import * as cod from './cod.mjs';
import { createOptimadeClient, optimadeProviders } from './optimade.mjs';
import { resolveQuery, resultScore } from './query.mjs';

export const sources = Object.freeze([
  { id: 'pubchem', name: 'PubChem', family: 'molecule', supported: true, noKey: true, formats: ['sdf'], docs: 'https://pubchem.ncbi.nlm.nih.gov/docs/pug-rest', endpoint: 'https://pubchem.ncbi.nlm.nih.gov/rest/pug/compound', access: 'Public; no key for the implemented endpoints.', license: 'US government data are generally public domain; third-party annotations may have separate terms.', browser: 'Hosted Chromium 2026-12-02 10:26 ABT: aspirin/CID 2244 loaded in 112 ms (one observation; not a continuing availability guarantee).', limits: '20 search hits; 4 MiB structure response; CID/name search and 3D SDF only.' },
  { id: 'rcsb-pdb', name: 'RCSB Protein Data Bank', family: 'macromolecule', supported: true, noKey: true, formats: ['cif', 'pdb'], docs: 'https://search.rcsb.org/; https://data.rcsb.org/', endpoint: 'https://search.rcsb.org/rcsbsearch/v2/query', access: 'Public; no key for the implemented endpoints.', license: 'wwPDB data usage policy and record-level citation apply.', browser: 'Hosted Chromium 2026-12-02 10:26 ABT: PDB 1CRN loaded in 21 ms (one observation; not a continuing availability guarantee).', limits: '20 search hits; 16 MiB coordinate response.' },
  { id: 'cod', name: 'Crystallography Open Database', family: 'crystal', supported: true, noKey: true, formats: ['cif'], docs: 'https://wiki.crystallography.net/RESTful_API/', endpoint: 'https://www.crystallography.net/cod/result', access: 'Public; no key for search and CIF retrieval per API documentation; this observation does not independently establish access policy.', license: 'Open access; cite COD and original publication, verify record-level rights before republication.', browser: 'Hosted Chromium 2026-12-02 10:26 ABT: ID 9008565 timed out after 12,001 ms in one run; this is not evidence of permanent unavailability or access restriction.', limits: '20 search hits; 8 MiB CIF response.' },
  { id: 'optimade-aflow', name: 'AFLOW', family: 'computed materials', supported: true, noKey: true, formats: ['xyz'], docs: 'https://www.optimade.org/specification/; https://www.optimade.org/providers-dashboard/providers/aflow.html', endpoint: 'https://aflow.org/API/optimade/v1/structures', access: 'Public listed OPTIMADE endpoint per provider index; browser observation is not a no-key policy test.', license: 'Check AFLOW record attribution and reuse terms.', browser: 'Hosted Chromium 2026-12-02 10:26 ABT: Si query returned a network failure in 6,491 ms in one run; this is not evidence of permanent unavailability or access restriction.', limits: 'Composition search; 20 hits; 8 MiB structure response; ordered single-element sites only.' },
  { id: 'optimade-alexandria', name: 'Alexandria (PBE)', family: 'computed materials', supported: true, noKey: true, formats: ['xyz'], docs: 'https://providers.optimade.org/index-metadbs/alexandria/v1/links; https://www.optimade.org/specification/', endpoint: 'https://alexandria.icams.rub.de/pbe/v1/structures', access: 'Public listed OPTIMADE endpoint.', license: 'OPTIMADE does not determine dataset rights; verify with Alexandria.', browser: 'Hosted Chromium 2026-12-02 10:26 ABT: Si query loaded a real 12-atom structure in 4,549 ms (one observation; not a continuing availability guarantee).', limits: 'PBE endpoint; composition search; 20 hits; ordered single-element sites only.' },
  { id: 'optimade-cod', name: 'COD via OPTIMADE', family: 'crystal', supported: true, noKey: true, formats: ['xyz'], docs: 'https://www.optimade.org/providers-dashboard/providers/cod.html; https://www.optimade.org/specification/', endpoint: 'https://www.crystallography.net/cod/optimade/v1/structures', access: 'Public listed OPTIMADE endpoint; browser observation is not a no-key policy test.', license: 'Open access; cite COD and original publication and verify record-level rights.', browser: 'Hosted Chromium 2026-12-02 10:26 ABT: Si query timed out after 12,000 ms in one run; this is not evidence of permanent unavailability or access restriction.', limits: 'Composition search; 20 hits; ordered single-element sites only; provider availability may be intermittent.' },
  { id: 'optimade-jarvis', name: 'JARVIS-DFT', family: 'computed materials', supported: true, noKey: true, formats: ['xyz'], docs: 'https://providers.optimade.org/index-metadbs/jarvis/v1/links; https://www.optimade.org/specification/', endpoint: 'https://jarvis.nist.gov/optimade/jarvisdft/v1/structures', access: 'Public listed OPTIMADE endpoint; browser observation is not a no-key policy test.', license: 'Check JARVIS dataset attribution and reuse terms.', browser: 'Hosted Chromium 2026-12-02 10:26 ABT: Si query returned a network failure in 120 ms in one run; this is not evidence of permanent unavailability or access restriction.', limits: 'Composition search; 20 hits; ordered single-element sites only.' },
  { id: 'optimade-nomad', name: 'NOMAD', family: 'computed materials', supported: true, noKey: true, formats: ['xyz'], docs: 'https://providers.optimade.org/index-metadbs/nmd/v1/links; https://www.optimade.org/specification/', endpoint: 'https://nomad-lab.eu/prod/v1/optimade/v1/structures', access: 'Public listed OPTIMADE provider; availability may vary.', license: 'Check entry and dataset-specific NOMAD terms.', browser: 'Hosted Chromium 2026-12-02 10:26 ABT: Si query loaded a real structure in 2,806 ms (one observation; not a continuing availability guarantee).', limits: 'Composition search; 20 hits; provider capabilities vary.' },
  { id: 'optimade-oqmd', name: 'OQMD', family: 'computed materials', supported: true, noKey: true, formats: ['xyz'], docs: 'https://www.oqmd.org/optimade/; https://providers.optimade.org/index-metadbs/oqmd/v1/links; https://www.optimade.org/specification/', endpoint: 'https://oqmd.org/optimade/v1/structures', access: 'Public listed OPTIMADE endpoint; browser observation is not a no-key policy test.', license: 'Check OQMD data attribution and reuse terms.', browser: 'Hosted Chromium 2026-12-02 10:26 ABT: Si query timed out after 12,000 ms in one run; this is not evidence of permanent unavailability or access restriction.', limits: 'Composition search; 20 hits; ordered single-element sites only.' },
  { id: 'optimade-mp', name: 'Materials Project (OPTIMADE)', family: 'computed materials', supported: true, noKey: true, formats: ['xyz'], docs: 'https://www.optimade.org/providers-dashboard/providers/mp.html; https://www.optimade.org/specification/', endpoint: 'https://optimade.materialsproject.org/v1/structures', access: 'Public OPTIMADE endpoint listed by the official provider dashboard; no key documented for this endpoint. The separate main Materials Project API requires a key.', license: 'Materials Project data are public; cite the retrieved database version and follow current Materials Project terms.', browser: 'Hosted Chromium 2026-12-02 10:26 ABT: Si query returned a network failure in 79 ms in one run; this is not evidence of permanent unavailability or access restriction.', limits: 'Composition search; 20 hits; ordered single-element sites only. Dashboard reports 154,387 structures and 55/61 OPTIMADE validation checks.' },
  { id: 'materials-project', name: 'Materials Project main API', family: 'computed materials', supported: false, noKey: false, formats: [], docs: 'https://docs.materialsproject.org/downloading-data/using-the-api', endpoint: 'https://api.materialsproject.org/', access: 'Account and API key required by main API.', license: 'Usage is subject to Materials Project terms; cite the database version.', browser: 'Not implemented.', limits: 'Deferred; public OPTIMADE client is provided separately.' },
  { id: 'nist-asd', name: 'NIST Atomic Spectra Database', family: 'atomic spectra', supported: false, noKey: true, formats: [], docs: 'https://physics.nist.gov/PhysRefData/ASD/', endpoint: 'https://physics.nist.gov/asd', access: 'No key needed for web interface; no JSON API verified.', license: 'Review NIST citation and reuse guidance.', browser: 'No client; CORS unverified.', limits: 'Web interface parsing deferred.' },
  { id: 'nist-webbook', name: 'NIST Chemistry WebBook', family: 'molecules and thermochemistry', supported: false, noKey: true, formats: [], docs: 'https://webbook.nist.gov/chemistry/', endpoint: 'https://webbook.nist.gov/chemistry/', access: 'Public web access; no key.', license: 'Review NIST citation and reuse guidance.', browser: 'No client; stable JSON structure API and CORS unverified.', limits: 'Structure acquisition deferred.' },
  { id: 'icsd', name: 'Inorganic Crystal Structure Database', family: 'crystal', supported: false, noKey: false, formats: [], docs: 'https://icsd.products.fiz-karlsruhe.de/', endpoint: 'https://icsd.products.fiz-karlsruhe.de/', access: 'Licensed subscription.', license: 'License governs use and redistribution.', browser: 'No public client.', limits: 'No no-key public endpoint established.' },
  { id: 'ccdc-csd', name: 'Cambridge Structural Database', family: 'molecule and crystal', supported: false, noKey: false, formats: [], docs: 'https://www.ccdc.cam.ac.uk/structures/', endpoint: 'https://www.ccdc.cam.ac.uk/structures/', access: 'License/account required.', license: 'CCDC terms govern use and redistribution.', browser: 'No public client.', limits: 'No no-key public endpoint established.' },
  { id: 'materials-cloud-mc3d-pbesol-v2', name: 'Materials Cloud MC3D PBEsol-v2', family: 'computed materials', supported: true, noKey: true, formats: ['xyz'], docs: 'https://optimade.materialscloud.org/main/mc3d-pbesol-v2/v1/; https://archive.materialscloud.org/record/2025.139', endpoint: 'https://optimade.materialscloud.org/main/mc3d-pbesol-v2/v1/structures', access: 'Public OPTIMADE endpoint; no key documented.', license: 'Record metadata did not state a license in the reviewed page; cite DOI 10.24435/materialscloud:jn-ac and verify upstream source rights before republication.', browser: 'Hosted Chromium 2026-12-02 10:26 ABT: Si query loaded a real structure in 415 ms (one observation; not a continuing availability guarantee).', limits: 'Composition search; 20 hits; ordered single-element sites only.' },
  { id: 'materials-cloud', name: 'Materials Cloud datasets', family: 'computed materials', supported: false, noKey: true, formats: [], docs: 'https://optimade.dev.materialscloud.org/', endpoint: 'https://optimade.materialscloud.org/', access: 'Public OPTIMADE provider; dataset URLs vary.', license: 'Rights are dataset-specific.', browser: 'Additional datasets not selected; CORS not verified.', limits: 'Family catalogue is broader than the fixed MC3D PBEsol-v2 client.' },
]);

export const optimadeClients = Object.freeze(Object.fromEntries(
  Object.values(optimadeProviders).map((provider) => [provider.id, createOptimadeClient(provider)]),
));

const clients = Object.freeze({ pubchem, 'rcsb-pdb': rcsb, cod, ...optimadeClients });

export async function searchDatabases(query, { sourceIds = sources.filter((source) => source.supported).map((source) => source.id), signal, fetchImpl, broadText = false } = {}) {
  if (!Array.isArray(sourceIds) || sourceIds.length > 12 || sourceIds.some((id) => !Object.hasOwn(clients, id))) {
    throw new TypeError('sourceIds must contain up to 12 supported source IDs');
  }
  const intent = resolveQuery(query, { broadText });
  const settled = await Promise.allSettled(sourceIds.map((id) => clients[id].search(intent, { signal, fetchImpl })));
  const candidates = settled.flatMap((item) => item.status === 'fulfilled' ? item.value : []);
  const sourcePriority = (result) => intent.intent === 'identifier'
    ? result.source === (intent.numericId ? 'pubchem' : 'rcsb-pdb') ? 0 : 1
    : (intent.intent === 'name' || intent.intent === 'formula') && result.source === 'pubchem' ? 0 : 1;
  const ranked = candidates.map((result, candidateIndex) => ({ result, score: resultScore(result, intent), candidateIndex }))
    .sort((a, b) => b.score - a.score || sourcePriority(a.result) - sourcePriority(b.result) || String(a.result.source).localeCompare(String(b.result.source)) || a.candidateIndex - b.candidateIndex);
  const seen = new Set();
  const unique = ranked.filter(({ result }) => {
    const key = `${result.source}\u0000${result.id}`;
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
  const exactCutoff = intent.broadText ? 700 : 1;
  const exact = unique.filter((item) => item.score >= exactCutoff).map(({ result }) => ({ ...result, matchType: 'exact' }));
  const related = intent.broadText ? unique.filter((item) => item.score < exactCutoff).map(({ result }) => ({ ...result, matchType: 'related' })) : [];
  const results = exact;
  Object.defineProperties(results, {
    errors: { value: settled.flatMap((item, index) => item.status === 'rejected' ? [{ source: sourceIds[index], error: item.reason?.message ?? 'Search failed' }] : []), enumerable: false },
    relatedResults: { value: related, enumerable: false },
    query: { value: Object.freeze({ intent: intent.intent, exact: intent.exact, related: intent.related, text: intent.text }), enumerable: false },
  });
  if (!results.length && !related.length && results.errors.length && settled.every((item) => item.status === 'rejected')) {
    throw new AggregateError(settled.filter((item) => item.status === 'rejected').map((item) => item.reason), 'All selected data source searches failed');
  }
  return results;
}

export async function loadStructure(source, id, options = {}) {
  const client = clients[source];
  if (!client) throw new TypeError(`Unsupported structure source: ${String(source)}`);
  return client.load(id, options);
}

export { pubchem, rcsb, cod, optimadeProviders, resolveQuery };
