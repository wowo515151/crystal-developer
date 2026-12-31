import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { createHash } from 'node:crypto';
import { createReadStream, existsSync, lstatSync, readFileSync, mkdirSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { isPublicProfileVerification, isPublicPagesProfileCheck } from './public-profile-verification-identity.mjs';
import { inspectOrbitalLaunch } from './check-cafes-pages-launch.mjs';

const releaseCheck = isPublicPagesProfileCheck(process.env);
assert.ok(isPublicProfileVerification(process.env) || releaseCheck, 'exact public verification or Pages release identity required');
const root = path.resolve('dist');
const pagesUrl = process.env.PAGES_URL;
const sha256 = bytes => createHash('sha256').update(bytes).digest('hex');
if (pagesUrl) {
  assert.ok(releaseCheck, 'published checks require the exact Pages release identity');
  assert.equal(pagesUrl, 'https://wowo515151.github.io/crystal-developer/');
}
async function readSiteFile(relative, expectedDigest, maxBytes = 32 * 1024 * 1024) {
  if (!pagesUrl) return readFileSync(path.join(root, relative));
  assert.match(expectedDigest || '', /^[a-f0-9]{64}$/u, 'published checks require a build-bound digest');
  const response = await fetch(new URL(relative, pagesUrl), { redirect: 'error' });
  assert.equal(response.status, 200, relative);
  const chunks = [];
  let size = 0;
  for await (const chunk of response.body) {
    size += chunk.length;
    assert.ok(size <= maxBytes, relative + ' exceeds the bounded response size');
    chunks.push(chunk);
  }
  const bytes = Buffer.concat(chunks, size);
  assert.equal(sha256(bytes), expectedDigest, relative + ' differs from tested artifact');
  return bytes;
}
const releaseBytes = await readSiteFile('site-release.json', process.env.EXPECTED_SITE_RELEASE_SHA256);
const release = JSON.parse(releaseBytes.toString('utf8'));
const inventoryBytes = await readSiteFile('site-inventory.json', process.env.EXPECTED_SITE_INVENTORY_SHA256);
const inventory = JSON.parse(inventoryBytes);
assert.equal(release.source.commit, process.env.GITHUB_SHA);
assert.equal(inventory.source.commit, process.env.GITHUB_SHA);
if (pagesUrl) {
  assert.ok(Array.isArray(inventory.files) && inventory.files.length > 0 && inventory.files.length <= 10000);
  const paths = new Set();
  let total = 0;
  for (const file of inventory.files) {
    assert.match(file.path, /^(?:[A-Za-z0-9._-]+\/)*[A-Za-z0-9._-]+$/u);
    assert.ok(!file.path.split('/').some(part => part === '.' || part === '..') && !paths.has(file.path));
    assert.ok(Number.isSafeInteger(file.bytes) && file.bytes >= 0 && file.bytes <= 100 * 1024 * 1024);
    assert.match(file.sha256, /^[a-f0-9]{64}$/u);
    paths.add(file.path);
    total += file.bytes;
  }
  assert.ok(total <= 250 * 1024 * 1024);
  for (let i = 0; i < inventory.files.length; i += 4) {
    await Promise.all(inventory.files.slice(i, i + 4).map(async file => {
      const bytes = await readSiteFile(file.path.split('/').map(encodeURIComponent).join('/'), file.sha256, file.bytes + 1);
      assert.equal(bytes.length, file.bytes, file.path);
    }));
  }
}
const manifest = JSON.parse((await readSiteFile('dataviewer/orbitals/library.json', process.env.EXPECTED_ORBITAL_LIBRARY_SHA256)).toString('utf8'));
assert.equal(manifest.datasets.length, 101);
assert.equal(manifest.datasets.reduce((sum, dataset) => sum + dataset.fields.length, 0), 9338);
const server = createServer((request, response) => {
  let relative;
  try { relative = decodeURIComponent(new URL(request.url, 'http://127.0.0.1').pathname).replace(/^\//u, ''); }
  catch { response.writeHead(400).end(); return; }
  if (!relative || relative.endsWith('/')) relative += 'index.html';
  if (relative.split('/').some(part => !part || part === '.' || part === '..' || part.includes('\\'))) {
    response.writeHead(400).end(); return;
  }
  const filename = path.join(root, ...relative.split('/'));
  if (!existsSync(filename) || !lstatSync(filename).isFile() || lstatSync(filename).isSymbolicLink()) {
    response.writeHead(404).end(); return;
  }
  const type = /\.(?:mjs|js)$/u.test(relative) ? 'text/javascript' : relative.endsWith('.html') ? 'text/html'
    : relative.endsWith('.css') ? 'text/css' : relative.endsWith('.json') ? 'application/json' : 'application/octet-stream';
  response.writeHead(200, { 'Content-Type': type });
  createReadStream(filename).pipe(response);
});
let browser;
try {
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  const base = pagesUrl ?? `http://127.0.0.1:${server.address().port}/`;
  const origin = new URL(base).origin;
  const { chromium } = await import('playwright');
  browser = await chromium.launch({ headless: true });
  const page = await browser.newPage();
  const external = [], fields = [];
  await page.route('**/*', route => {
    const url = new URL(route.request().url());
    if (url.origin !== origin) { external.push(url.origin); return route.abort(); }
    if (url.pathname.includes('/dataviewer/orbitals/data/')) fields.push(url.pathname);
    return route.continue();
  });
  await page.goto(new URL('dataviewer/', base).href);
  await page.waitForFunction(() => document.querySelector('#orbital-library-status')?.textContent.includes('101 source-attributed datasets'));
  await page.locator('#orbital-panel > summary').click();
  await page.locator('#orbital-withheld-panel > summary').click();
  assert.equal(await page.locator('#orbital-withheld-list li').count(), 8);
  await page.selectOption('#orbital-dataset', 'materials-cloud-al-neutral');
  assert.equal(await page.locator('#orbital-field option').count(), 1);
  const cafes = manifest.datasets.find(dataset => dataset.providerId === 'cafes-qm9-spatial');
  await page.selectOption('#orbital-dataset', cafes.id);
  assert.equal(await page.locator('#orbital-field option').count(), cafes.fields.length);
  for (const id of ['molstar-tmalign', 'webgpu-q-cpu-h2']) {
    await page.goto(new URL('dataviewer/solvers/?solver=' + id, base).href);
    await page.getByText('NOT AVAILABLE', { exact: true }).waitFor();
    assert.ok(await page.getByText(/exact bundled source rights/u).count());
  }
  const profile = JSON.parse(readFileSync('solver-pipeline/hosted-cafes-qh9-gpujs-pages/profile.json', 'utf8'));
  const orbitalLaunch = await inspectOrbitalLaunch(page, base, profile, {
    source: process.env.GITHUB_SHA, releaseSHA256: sha256(releaseBytes), inventorySHA256: sha256(inventoryBytes)
  }, { release, inventory, manifest });
  if (orbitalLaunch.status === 'unverified')
    console.warn('::warning title=Orbital launch unverified::Check ' + orbitalLaunch.stage + ' before the Chrome trial.');
  assert.deepEqual(external, []);
  assert.deepEqual(fields, []);

  const check = release.publicInventoryCheck;
  assert.equal(release.source.commit, process.env.GITHUB_SHA);
  assert.equal(inventory.source.commit, process.env.GITHUB_SHA);
  assert.equal(check.classifiedPaths, check.files);
  assert.match(check.originInventorySHA256, /^[a-f0-9]{64}$/u);
  for (const value of [check.files, check.bytes, check.packFiles, check.electronicDatasets, check.electronicFields,
    release.solverCatalogue.implementedCount, release.solverCatalogue.skippedCount]) {
    assert.ok(Number.isSafeInteger(value) && value >= 0);
  }
  assert.equal(release.solverCatalogue.implementedCount, 19);
  assert.equal(release.solverCatalogue.skippedCount, 11);
  const inventorySHA256 = createHash('sha256').update(inventoryBytes).digest('hex');
  console.log(`::notice title=Public profile verified::sha=${process.env.GITHUB_SHA} files=${check.files} bytes=${check.bytes} packs=${check.packFiles} datasets=${check.electronicDatasets} fields=${check.electronicFields} implemented=19 skipped=11 withheldRoutes=2 originSHA256=${check.originInventorySHA256} inventorySHA256=${inventorySHA256} browser=selection-and-unavailable-passed`);
  const evidence = { source: process.env.GITHUB_SHA, run: process.env.GITHUB_RUN_ID,
    origin: pagesUrl ?? 'hosted-runner-loopback', datasets: 101, fields: 9338, withheldRoutes: 2,
    releaseSHA256: sha256(releaseBytes),
    inventorySHA256, orbitalLaunch, scope: 'UI selection, withheld routes and orbital launch metadata only' };
  if (releaseCheck) {
    mkdirSync('dataviewer-evidence', { recursive: true });
    writeFileSync('dataviewer-evidence/public-profile-browser.json', JSON.stringify(evidence, null, 2) + '\n');
  }
  console.log(JSON.stringify(evidence));
} finally {
  await browser?.close();
  await new Promise(resolve => server.close(resolve));
}
