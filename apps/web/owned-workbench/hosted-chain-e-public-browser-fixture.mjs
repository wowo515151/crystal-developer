import { reopenChainEProject } from '/packages/chains/src/chain-e.js';
import { sha256Text } from '/packages/chains/src/sha256.js';

const entry = '-0PErIpuBxg6lWmUYMB9KfppzNF5', upload = 'JhbxQD1lRlKWk6RvU779Lg';
const check = (v, code) => { if (!v) throw Object.assign(Error(), { safeCode: code }); };
const el = id => document.getElementById(id);
const part = name => el('chain-e-panel').querySelector(`[data-part="${name}"]`);
const wait = async test => { const end = performance.now() + 30000;
  while (!test()) { check(performance.now() < end, 'WAIT_TIMEOUT'); await new Promise(r => setTimeout(r, 50)); } };
const realFetch = fetch.bind(globalThis), requests = [];
globalThis.fetch = async (url, init = {}) => {
  const u = new URL(typeof url === 'string' ? url : url.url, location.href);
  if (u.origin === location.origin) return realFetch(url, init);
  check(u.origin === 'https://nomad-lab.eu' && !u.search && !u.hash && init.method === 'POST' &&
    init.credentials === 'omit' && init.redirect === 'error' && requests.length < 3, 'REQUEST_POLICY');
  const body = JSON.parse(init.body), route = u.pathname === '/prod/v1/api/v1/entries/query' ? 'entries' :
    u.pathname === '/prod/v1/api/v1/graph/query' ? 'graph' : '';
  check(route && (requests.length < 2 ? route === 'entries' && body.owner === 'public' && body.query?.entry_id === entry
    : route === 'graph' && Object.keys(body.entries ?? {}).length === 1 && Object.hasOwn(body.entries, entry)), 'REQUEST_SCOPE');
  const observed = { route, status: null }; requests.push(observed);
  const response = await realFetch(url, init); observed.status = response.status; return response;
};
let report, phase = 'IMPORT';
try {
  await import('/apps/web/owned-workbench/entry.mjs');
  await wait(() => el('chain-f-panel').querySelector('[data-part="status"]').textContent === 'Source studies loaded.');
  phase = 'PROJECT'; el('title').value = 'Public NOMAD Chain E'; el('create').click();
  await wait(() => el('project-state').textContent.includes('indexeddb'));
  phase = 'SEARCH'; part('nomad-query').value = 'id:' + entry; part('nomad-search').click();
  await wait(() => part('nomad-results').options.length === 1 || part('nomad-status').textContent.includes('rejected:'));
  check(part('nomad-results').value === entry, 'ENTRY_UNAVAILABLE');
  phase = 'LOAD'; part('nomad-load').click();
  await wait(() => !part('nomad-save').disabled || part('nomad-status').textContent.includes('rejected:'));
  check(!part('nomad-save').disabled, 'RIGHTS_OR_LOAD_UNAVAILABLE');
  const preview = JSON.parse(part('nomad-preview').textContent), m = preview.metadata;
  check(preview.id === entry && m.nativeEntryId === entry && m.nativeUploadId === upload && m.chemicalFormulaReduced === 'OZn' &&
    m.siteCount === 2 && m.coordinateUnits === 'angstrom' && m.dimensionTypes?.join(',') === '1,1,1' &&
    preview.license === 'CC BY 4.0' && m.sourceLicense === preview.license, 'SOURCE_CRITERIA');
  check(requests.length === 3 && requests.every(x => x.status === 200), 'REQUEST_OUTCOMES');
  phase = 'RETAIN'; part('nomad-save').click();
  await wait(() => part('nomad-status').textContent.startsWith('Source retained.') || part('nomad-status').textContent.includes('rejected:'));
  check(part('nomad-status').textContent.startsWith('Source retained.'), 'RETAIN');
  phase = 'RUN'; part('nomad-run').click();
  await wait(() => part('status').textContent.includes('Native chain completed') || part('nomad-status').textContent.includes('rejected:'));
  const source = JSON.parse(part('source').textContent), mapping = JSON.parse(part('mapping').textContent), plane = JSON.parse(part('plane').textContent);
  check(source.retainedSource.providerRecordId === entry && source.retainedSource.representation.metadata.nativeUploadId === upload &&
    source.retainedSource.rights.status === 'source-declared-rights-not-independently-verified' &&
    source.retainedSource.upstreamRawBodySHA256 === null && mapping.mapping.length === 2 &&
    Number.isFinite(plane.dSpacingAngstrom) && plane.dSpacingAngstrom > 0 &&
    [...part('steps').children].every(x => x.textContent.includes('succeeded')), 'CHAIN_BINDING');
  phase = 'EXPORT'; part('export').click(); await wait(() => part('package').value.length > 0);
  const text = part('package').value, opened = await reopenChainEProject(text);
  check(opened.trust === 'integrity-checked-untrusted' && opened.result.inputs.record.externalReference.recordSHA256 === source.retainedSource.recordSHA256, 'INERT_BINDING');
  phase = 'REOPEN'; const count = requests.length; part('reopen').click();
  await wait(() => part('status').textContent.includes('Imported evidence remains unverified'));
  check(part('identity').textContent.includes('Imported') && part('save-evidence').disabled && requests.length === count, 'NO_REPLAY');
  report = { ok: true, sourceId: entry, uploadId: upload, requests, declaredLicense: preview.license,
    siteCount: 2, dimensionTypes: [1,1,1], units: 'angstrom', dataSHA256: await sha256Text(preview.data),
    referenceSHA256: source.retainedSource.recordSHA256, projectSHA256: await sha256Text(text),
    sourceBound: true, importedInert: true, inspectionRequests: 0, rawBodyRetained: false, scientificAdmission: false };
} catch (error) { report = { ok: false, phase, code: error?.safeCode ?? 'BROWSER_OR_SOURCE_UNAVAILABLE', requests }; }
await realFetch('/__chain_e_public_browser_result', { method: 'POST', headers: { 'Content-Type': 'application/json',
  'X-Fixture-Nonce': new URL(location.href).searchParams.get('nonce') }, body: JSON.stringify(report) });
