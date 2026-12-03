import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import { setTimeout as delay } from 'node:timers/promises';
import { mkdir, writeFile } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import { assertHostedEnvironment } from './acquisition.mjs';

const pagesUrl = 'https://wowo515151.github.io/crystal-developer/dataviewer/';
const expectedOrigin = new URL(pagesUrl).origin;
const reportPath = 'dataviewer-provider-probe/report.json';
const maxBytes = 1_000_000;
const expectedWorkflow = 'Read-only OPTIMADE search and structure probe from Pages origin';
const reviewedChromeImages = new Map([
  ['20261122.23.1', { browserVersion: '158.0.8127.36', manifestUrl: 'https://github.com/actions/runner-images/blob/ubuntu24/20261122.23/images/ubuntu/Ubuntu2404-Readme.md' }],
  ['20261129.29.1', { browserVersion: '158.0.8127.88', manifestUrl: 'https://github.com/actions/runner-images/blob/ubuntu24/20261129.29/images/ubuntu/Ubuntu2404-Readme.md' }],
]);
const runnerImageAliases = new Map([['20261122.23', '20261122.23.1'], ['20261129.29', '20261129.29.1']]);
assertHostedEnvironment();
assert.equal(process.platform, 'linux', 'probe is restricted to the reviewed hosted Linux image');
assert.equal(process.env.GITHUB_REPOSITORY, 'wowo515151/crystal-developer', 'probe repository identity');
assert.equal(process.env.GITHUB_REF, 'refs/heads/main', 'probe must run from the reviewed default branch');
assert.equal(process.env.GITHUB_EVENT_NAME, 'workflow_dispatch', 'probe must be manually dispatched');
assert.equal(process.env.GITHUB_WORKFLOW, expectedWorkflow, 'probe workflow identity');
assert.equal(process.env.HOSTED_EXECUTION_AUTHORIZED, 'true', 'hosted execution authorization is required');
assert.match(process.env.GITHUB_SHA ?? '', /^[a-f0-9]{40}$/u, 'probe commit identity');
assert.match(process.env.GITHUB_RUN_ID ?? '', /^\d+$/u, 'probe run identity');
assert.match(process.env.GITHUB_RUN_ATTEMPT ?? '', /^\d+$/u, 'probe run attempt identity');
assert.equal(process.env.GITHUB_RUN_ATTEMPT, '1', 'automatic reruns are disabled');
assert.equal(process.env.BROWSER_CHANNEL, 'chrome', 'probe may only use reviewed preinstalled Google Chrome');
const providers = [
  { id: 'materials-cloud-mc3d-pbe-v1', base: 'https://optimade.materialscloud.org/main/mc3d-pbe-v1', docs: 'https://optimade.materialscloud.org/' },
  { id: 'optimade-odbx-gnome', base: 'https://optimade-gnome.odbx.science', docs: 'https://www.optimade.org/providers-dashboard/providers/odbx.html' },
  { id: 'optimade-odbx-misc', base: 'https://optimade-misc.odbx.science', docs: 'https://www.optimade.org/providers-dashboard/providers/odbx.html' },
  { id: 'optimade-matterverse', base: 'https://optimade.matterverse.ai', docs: 'https://providers.optimade.org/index-metadbs/matterverse/v1/links' },
  { id: 'optimade-anyterial-altermagnets', base: 'https://altermagnets.anyterial.se/optimade/amdb', docs: 'https://www.optimade.org/providers-dashboard/providers/anyterial.html' },
];

function chromePath() {
  return ['/usr/bin/google-chrome', '/usr/bin/google-chrome-stable'].find(executable => existsSync(executable)) ?? null;
}

function reviewedImageVersion(value) {
  const normalized = String(value ?? '').replace(/^ubuntu24\//u, '').replace(/\/$/u, '');
  return runnerImageAliases.get(normalized) ?? normalized;
}

async function waitForJson(url, attempts = 50) {
  for (let i = 0; i < attempts; i++) {
    try { const response = await fetch(url); if (response.ok) return response.json(); } catch {}
    await delay(100);
  }
  throw new Error('Chrome DevTools endpoint did not start');
}

async function readPageResult(webSocket, expression) {
  const id = ++readPageResult.commandId;
  const pending = new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error('Browser evaluation timed out')), 35_000);
    const receive = (event) => {
      const packet = JSON.parse(String(event.data));
      if (packet.id !== id) return;
      clearTimeout(timer);
      webSocket.removeEventListener('message', receive);
      if (packet.error) reject(new Error(packet.error.message));
      else if (packet.result?.exceptionDetails) reject(new Error(String(packet.result.exceptionDetails.exception?.description ?? packet.result.exceptionDetails.text ?? 'browser evaluation failed').slice(0, 300)));
      else resolve(packet.result?.result?.value);
    };
    webSocket.addEventListener('message', receive);
  });
  webSocket.send(JSON.stringify({ id, method: 'Runtime.evaluate', params: { expression, awaitPromise: true, returnByValue: true } }));
  return pending;
}
readPageResult.commandId = 0;

const report = { schema: 'crystaldeveloper.dataviewer.optimade-pages-probe.v1', startedAt: new Date().toISOString(), pagesUrl, origin: expectedOrigin, maxBytes,
  sourceIdentity: { repository: process.env.GITHUB_REPOSITORY, ref: process.env.GITHUB_REF, commit: process.env.GITHUB_SHA, runId: process.env.GITHUB_RUN_ID, attempt: process.env.GITHUB_RUN_ATTEMPT,
    nodeVersion: process.versions.node, runnerOS: process.env.RUNNER_OS, runnerArch: process.env.RUNNER_ARCH, imageOS: process.env.ImageOS ?? null, imageVersion: process.env.ImageVersion ?? null }, browser: null, providers: [] };
const binary = chromePath();
const normalizedImageVersion = reviewedImageVersion(process.env.ImageVersion);
const reviewedImage = reviewedChromeImages.get(normalizedImageVersion);
if (!binary) {
  report.browser = { status: 'not-run', reason: 'No reviewed preinstalled Google Chrome binary found; no downloads or installs were attempted.' };
  report.providers = providers.map(({ id, base }) => ({ id, base, status: 'not-run' }));
  report.finishedAt = new Date().toISOString();
  await mkdir('dataviewer-provider-probe', { recursive: true });
  await writeFile(reportPath, `${JSON.stringify(report, null, 2)}\n`, 'utf8');
  throw new Error('No reviewed preinstalled Google Chrome binary found; see bounded JSON report');
}
const chromeVersion = spawnSync(binary, ['--version'], { encoding: 'utf8', timeout: 15_000 });
const detectedChromeVersion = chromeVersion.status === 0 ? chromeVersion.stdout.match(/^Google Chrome ([\d.]+)/u)?.[1] ?? null : null;
if (!reviewedImage || !detectedChromeVersion || detectedChromeVersion !== reviewedImage.browserVersion) {
  report.browser = { status: 'not-run', reason: 'The hosted image and Chrome binary pair is not in the reviewed allowlist.', binaryPath: binary,
    versionProbe: { exitCode: chromeVersion.status, signal: chromeVersion.signal ?? null, errorCode: chromeVersion.error?.code ?? null,
      stdout: String(chromeVersion.stdout ?? '').trim().slice(0, 120), stderr: String(chromeVersion.stderr ?? '').trim().slice(0, 120) },
    detectedChromeVersion, reviewedImageVersion: normalizedImageVersion || null };
  report.providers = providers.map(({ id, base }) => ({ id, base, status: 'not-run' }));
  report.finishedAt = new Date().toISOString();
  await mkdir('dataviewer-provider-probe', { recursive: true });
  await writeFile(reportPath, `${JSON.stringify(report, null, 2)}\n`, 'utf8');
  throw new Error('Preinstalled Chrome image/version pair was not reviewed; see bounded JSON report');
}
const chrome = spawn(binary, ['--headless=new', '--no-sandbox', '--disable-gpu', '--disable-dev-shm-usage', '--remote-debugging-address=127.0.0.1', '--remote-debugging-port=9222', '--user-data-dir=/tmp/crystal-optimade-probe-profile', 'about:blank'], { stdio: 'ignore' });
let socket;
try {
  const version = await waitForJson('http://127.0.0.1:9222/json/version');
  report.browser = { product: version.Browser, binaryVersion: chromeVersion.stdout.trim(), userAgent: version['User-Agent'], runnerImageVersion: normalizedImageVersion, officialRunnerManifestUrl: reviewedImage.manifestUrl };
  const page = await fetch('http://127.0.0.1:9222/json/new?about:blank', { method: 'PUT' }).then((response) => response.json());
  socket = new WebSocket(page.webSocketDebuggerUrl);
  await new Promise((resolve, reject) => { socket.addEventListener('open', resolve, { once: true }); socket.addEventListener('error', reject, { once: true }); });
  await readPageResult(socket, `location.href = ${JSON.stringify(pagesUrl)}; true`);
  const pageIdentity = await readPageResult(socket, `(async () => { for (let i = 0; i < 100; i++) { if (location.origin === ${JSON.stringify(expectedOrigin)} && location.pathname.replace(/\\/$/, '') === '/crystal-developer/dataviewer' && document.readyState === 'complete') return { origin: location.origin, path: location.pathname, readyState: document.readyState }; await new Promise(resolve => setTimeout(resolve, 250)); } throw new Error('published Pages origin/path did not load'); })()`);
  assert.equal(pageIdentity?.origin, expectedOrigin, 'provider fetch page must have the published Pages origin');
  assert.equal(String(pageIdentity?.path ?? '').replace(/\/$/u, ''), '/crystal-developer/dataviewer', 'provider fetch page must be the DataViewer path');
  for (const provider of providers) {
    const entry = { id: provider.id, base: provider.base, docs: provider.docs, pageOrigin: expectedOrigin, discovery: null, search: null, structure: null, status: 'failed' };
    try {
      const result = await readPageResult(socket, `((async () => {
        const max = ${maxBytes};
        async function json(url) {
          let response;
          try { response = await fetch(url, { credentials: 'omit', redirect: 'error', signal: AbortSignal.timeout(12000), headers: { Accept: 'application/vnd.api+json' } }); }
          catch (error) { return { ok: false, errorName: error?.name ?? 'Error', error: String(error?.message ?? error).slice(0, 220) }; }
          const retryAfter = response.headers.get('retry-after');
          if (response.status === 429) return { ok: false, status: 429, retryAfter, error: 'rate-limit; stopped without retry' };
          if (!response.ok) return { ok: false, status: response.status, retryAfter, error: 'http-error' };
          const length = Number(response.headers.get('content-length'));
          if (Number.isFinite(length) && length > max) return { ok: false, status: response.status, error: 'response-too-large' };
          const reader = response.body.getReader(); const chunks = []; let size = 0;
          try { while (true) { const part = await reader.read(); if (part.done) break; size += part.value.byteLength; if (size > max) { await reader.cancel(); return { ok: false, status: response.status, error: 'response-too-large' }; } chunks.push(part.value); } }
          finally { reader.releaseLock(); }
          const bytes = new Uint8Array(size); let offset = 0; for (const chunk of chunks) { bytes.set(chunk, offset); offset += chunk.byteLength; }
          try { return { ok: true, status: response.status, retryAfter, json: JSON.parse(new TextDecoder().decode(bytes)) }; }
          catch { return { ok: false, status: response.status, error: 'invalid-json' }; }
        }
        const fields = 'chemical_formula_reduced,chemical_formula_descriptive,nsites,lattice_vectors,cartesian_site_positions,species_at_sites,species';
        const discoveryUrl = new URL(${JSON.stringify(provider.base + '/v1/structures')});
        const documentedExampleQuery = ${JSON.stringify(provider.id)} === 'optimade-anyterial-altermagnets';
        if (documentedExampleQuery) discoveryUrl.searchParams.set('filter', 'chemical_formula_reduced="CrSb"');
        discoveryUrl.searchParams.set('page_limit', '10'); discoveryUrl.searchParams.set('response_fields', fields);
        const discovery = await json(discoveryUrl.href);
        if (!discovery.ok) return { discovery: { status: discovery.status ?? null, retryAfter: discovery.retryAfter ?? null, errorName: discovery.errorName ?? null, error: discovery.error }, search: null, structure: null };
        const candidates = Array.isArray(discovery.json?.data) ? discovery.json.data : [];
        const item = candidates.find((row) => {
          const a = row?.attributes ?? {};
          const formula = a.chemical_formula_reduced;
          return typeof row?.id === 'string' && row.id.length > 0 && row.id.length <= 160 && typeof formula === 'string' && formula.length <= 80 && /^[A-Z][a-z]?\\d*(?:[A-Z][a-z]?\\d*)*$/u.test(formula) && Array.isArray(a.lattice_vectors) && Array.isArray(a.cartesian_site_positions) && Array.isArray(a.species_at_sites) && Array.isArray(a.species);
        });
        if (!item) return { discovery: { ok: true, status: discovery.status, count: candidates.length, result: documentedExampleQuery ? 'documented CrSb exact-formula query returned no bounded structure' : 'no bounded structure with exact reduced formula in first page' }, search: null, structure: null };
        const formula = item.attributes.chemical_formula_reduced;
        const searchUrl = new URL(${JSON.stringify(provider.base + '/v1/structures')});
        searchUrl.searchParams.set('filter', 'chemical_formula_reduced="' + formula + '"'); searchUrl.searchParams.set('page_limit', '10'); searchUrl.searchParams.set('response_fields', fields);
        const search = documentedExampleQuery ? discovery : await json(searchUrl.href);
        if (!search.ok) return { discovery: { ok: true, status: discovery.status, count: candidates.length }, search: { status: search.status ?? null, retryAfter: search.retryAfter ?? null, errorName: search.errorName ?? null, error: search.error, formula }, structure: null };
        const matches = Array.isArray(search.json?.data) ? search.json.data : [];
        const selected = matches.find((row) => row?.id === item.id) ?? matches.find((row) => row?.attributes?.chemical_formula_reduced === formula);
        if (!selected) return { discovery: { ok: true, status: discovery.status, count: candidates.length }, search: { ok: true, status: search.status, count: matches.length, formula }, structure: null };
        const structureUrl = ${JSON.stringify(provider.id)} === 'optimade-matterverse'
          ? new URL(${JSON.stringify(provider.base + '/v1/structures')})
          : new URL(${JSON.stringify(provider.base + '/v1/structures/') } + encodeURIComponent(selected.id));
        if (${JSON.stringify(provider.id)} === 'optimade-matterverse') {
          structureUrl.searchParams.set('filter', 'id="' + selected.id.replaceAll('"', '\\"') + '"');
          structureUrl.searchParams.set('page_limit', '1');
        }
        structureUrl.searchParams.set('response_fields', fields);
        const loaded = documentedExampleQuery ? { ok: true, status: discovery.status, json: { data: [selected] } } : await json(structureUrl.href);
        if (!loaded.ok) return { discovery: { ok: true, status: discovery.status, count: candidates.length }, search: { ok: true, status: search.status, count: matches.length, id: selected.id, formula }, structure: { status: loaded.status ?? null, retryAfter: loaded.retryAfter ?? null, errorName: loaded.errorName ?? null, error: loaded.error } };
        const record = Array.isArray(loaded.json?.data) ? loaded.json.data[0] : loaded.json?.data; const attr = record?.attributes ?? {};
        const lattice = attr.lattice_vectors, positions = attr.cartesian_site_positions, sites = attr.species_at_sites, species = attr.species;
        const valid = Array.isArray(lattice) && lattice.length === 3 && lattice.every((row) => Array.isArray(row) && row.length === 3 && row.every(Number.isFinite)) && Array.isArray(positions) && Array.isArray(sites) && Array.isArray(species) && sites.length > 0 && sites.length <= 100000 && positions.length === sites.length && positions.every((row) => Array.isArray(row) && row.length === 3 && row.every(Number.isFinite));
        const speciesValid = valid && sites.every(site => species.some(s => s?.name === site && Array.isArray(s.chemical_symbols) && s.chemical_symbols.length === 1 && /^[A-Z][a-z]?$/u.test(s.chemical_symbols[0]) && Array.isArray(s.concentration) && s.concentration.length === 1 && s.concentration[0] === 1));
        return { discovery: { ok: true, status: discovery.status, count: candidates.length, query: documentedExampleQuery ? 'chemical_formula_reduced="CrSb"' : undefined }, search: { ok: true, status: search.status, count: matches.length, id: selected.id, formula }, structure: { ok: Boolean(speciesValid && record?.id === selected.id && attr.chemical_formula_reduced === formula), status: loaded.status, id: record?.id ?? null, siteCount: sites?.length ?? null, latticeValid: Boolean(valid), orderedSpeciesValid: Boolean(speciesValid), retrievalMode: documentedExampleQuery ? 'exact-formula-query' : ${JSON.stringify(provider.id)} === 'optimade-matterverse' ? 'exact-id-filter' : 'record-endpoint', coordinateUnits: 'OPTIMADE Cartesian coordinates and lattice vectors are angstroms' } };
      })())`);
      entry.discovery = result?.discovery ?? null;
      entry.search = result?.search ?? null;
      entry.structure = result?.structure ?? null;
      if (result?.search?.ok && result.search.count > 0 && result?.structure?.ok) entry.status = 'browser-search-load-pass';
      else if (!result?.discovery?.ok) entry.status = 'browser-discovery-failed';
      else if (result?.discovery?.ok && result?.search === null) entry.status = 'no-usable-record-in-bounded-page';
      else if (result?.search?.ok && result.search.count === 0) entry.status = 'exact-formula-search-no-match';
      else if (result?.search?.ok && result.search.count > 0 && result?.structure && !result.structure.ok) entry.status = 'selected-structure-load-failed';
      else entry.status = 'browser-search-or-structure-failed';
    } catch (error) {
      entry.error = String(error?.message ?? error).slice(0, 300);
    }
    report.providers.push(entry);
  }
} finally {
  socket?.close();
  chrome.kill('SIGTERM');
  await Promise.race([new Promise(resolve => chrome.once('exit', resolve)), delay(5_000)]);
  report.finishedAt = new Date().toISOString();
  await mkdir('dataviewer-provider-probe', { recursive: true });
  await writeFile(reportPath, `${JSON.stringify(report, null, 2)}\n`, 'utf8');
}

if (report.providers.some((provider) => provider.status === 'browser-search-load-pass')) {
  console.log(`Wrote bounded browser-origin JSON probe report: ${reportPath}`);
} else {
  console.error(`No candidate passed from the published Pages origin; see ${reportPath}`);
  process.exitCode = 1;
}
