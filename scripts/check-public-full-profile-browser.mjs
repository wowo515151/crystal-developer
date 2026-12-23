import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { createHash } from 'node:crypto';
import { createReadStream, existsSync, lstatSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { isPublicProfileVerification } from './public-profile-verification-identity.mjs';

assert.ok(isPublicProfileVerification(process.env), 'exact non-deploy verification identity required');
const root = path.resolve('dist');
const manifest = JSON.parse(readFileSync(path.join(root, 'dataviewer/orbitals/library.json'), 'utf8'));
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
  const origin = `http://127.0.0.1:${server.address().port}`;
  const { chromium } = await import('playwright');
  browser = await chromium.launch({ headless: true });
  const page = await browser.newPage();
  const external = [], fields = [];
  await page.route('**/*', route => {
    const url = new URL(route.request().url());
    if (url.origin !== origin) { external.push(url.origin); return route.abort(); }
    if (url.pathname.startsWith('/dataviewer/orbitals/data/')) fields.push(url.pathname);
    return route.continue();
  });
  await page.goto(`${origin}/dataviewer/`);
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
    await page.goto(`${origin}/dataviewer/solvers/?solver=${id}`);
    await page.getByText('NOT AVAILABLE', { exact: true }).waitFor();
    assert.ok(await page.getByText(/exact bundled source rights/u).count());
  }
  assert.deepEqual(external, []);
  assert.deepEqual(fields, []);
  const release = JSON.parse(readFileSync(path.join(root, 'site-release.json'), 'utf8'));
  const inventoryBytes = readFileSync(path.join(root, 'site-inventory.json'));
  const inventory = JSON.parse(inventoryBytes);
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
  console.log(JSON.stringify({ source: process.env.GITHUB_SHA, run: process.env.GITHUB_RUN_ID,
    datasets: 101, fields: 9338, withheldRoutes: 2, scope: 'emitted UI selection and unavailable routes only' }));
} finally {
  await browser?.close();
  await new Promise(resolve => server.close(resolve));
}
