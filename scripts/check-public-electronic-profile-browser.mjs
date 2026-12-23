import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { createReadStream, existsSync, mkdtempSync, rmSync, statSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { assertHostedEnvironment } from './acquisition.mjs';
import { stageVerifiedElectronicBaseline } from './stage-verified-electronic-baseline.mjs';
import { buildCafesSpatialLibrary } from './build-cafes-spatial-library.mjs';
import { validateElectronicPackage } from './validate-electronic-package.mjs';

assertHostedEnvironment();
const identity = { sourceRepository: process.env.GITHUB_REPOSITORY, sourceRef: process.env.GITHUB_REF,
  sourceCommit: process.env.GITHUB_SHA, workflowRunId: process.env.GITHUB_RUN_ID, workflowRunAttempt: process.env.GITHUB_RUN_ATTEMPT };
assert.equal(identity.sourceRepository, 'wowo515151/crystal-developer');
assert.equal(identity.sourceRef, 'refs/heads/main');
const root = mkdtempSync(path.join(os.tmpdir(), 'crystal-public-browser-'));
let server, browser;
try {
  const orbitalsRoot = path.join(root, 'dataviewer', 'orbitals');
  const evidencePath = path.join(root, 'receipt.json');
  stageVerifiedElectronicBaseline({ destinationRoot: orbitalsRoot, outputEvidencePath: evidencePath, identity, publicRights: true });
  buildCafesSpatialLibrary({ orbitalsRoot, evidencePath,
    stagedCatalogueDir: path.resolve('electronic-pipeline/fixtures/cafes-qm9/catalogue'),
    noticePath: path.resolve('electronic-pipeline/fixtures/cafes-qm9/NOTICE.md'), sourceCommit: identity.sourceCommit });
  const { manifest, summary } = validateElectronicPackage({ siteRoot: root, evidencePath, identity });
  assert.equal(manifest.datasets.length, 101);
  assert.equal(summary.fieldCount, 9338);
  const emitted = new Set(['library.json', 'NOTICES.txt', 'CAFES-QM9-NOTICE.txt',
    ...manifest.datasets.flatMap(dataset => dataset.fields.map(field => field.file))]);
  const requestedFields = [];
  server = createServer((request, response) => {
    const pathname = new URL(request.url, 'http://127.0.0.1').pathname;
    let filename;
    if (pathname === '/assets/dataviewer-3dmol.js') filename = path.resolve('node_modules/3dmol/build/3Dmol-min.js');
    else if (pathname.startsWith('/dataviewer/orbitals/') && emitted.has(pathname.slice('/dataviewer/orbitals/'.length))) {
      const relative = pathname.slice('/dataviewer/orbitals/'.length);
      filename = path.join(orbitalsRoot, relative);
      if (relative !== 'library.json') requestedFields.push(relative);
    } else if (pathname.startsWith('/dataviewer/')) {
      const relative = pathname.slice('/dataviewer/'.length) || 'index.html';
      if (/^(?:[a-zA-Z0-9_-]+\/)*[a-zA-Z0-9_.-]+$/u.test(relative)
        && !relative.split('/').some(part => part === '.' || part === '..')
        && (/\.(?:mjs|css|html)$/u.test(relative) || ['fixtures/water.xyz', 'sources.json'].includes(relative))) {
        filename = path.resolve('dataviewer', relative);
      }
    }
    if (!filename || !existsSync(filename) || !statSync(filename).isFile()) { response.writeHead(404).end(); return; }
    const type = filename.endsWith('.mjs') || filename.endsWith('.js') ? 'text/javascript'
      : filename.endsWith('.html') ? 'text/html' : filename.endsWith('.css') ? 'text/css'
        : filename.endsWith('.json') ? 'application/json' : 'application/octet-stream';
    response.writeHead(200, { 'Content-Type': type }); createReadStream(filename).pipe(response);
  });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  const origin = `http://127.0.0.1:${server.address().port}`;
  const { chromium } = await import('playwright');
  browser = await chromium.launch({ channel: 'chrome', headless: true });
  const page = await browser.newPage();
  await page.route('**/*', route => new URL(route.request().url()).origin === origin ? route.continue() : route.abort());
  await page.goto(`${origin}/dataviewer/`, { waitUntil: 'domcontentloaded' });
  await page.waitForFunction(() => document.querySelector('#orbital-library-status')?.textContent.includes('101 source-attributed datasets'));
  await page.locator('#orbital-panel > summary').click();
  await page.locator('#orbital-withheld-panel > summary').click();
  assert.equal(await page.locator('#orbital-withheld-list li').count(), 8);
  assert.match(await page.locator('#orbital-withheld-list [data-withheld-id="materialscloud-nio-down-projectors"]').innerText(), /NiO.*Unavailable/u);
  assert.match(await page.locator('#orbital-withheld-list [data-withheld-id="water-b3lyp-631gstar"]').innerText(), /Water.*Unavailable/u);
  const options = await page.locator('#orbital-dataset option').evaluateAll(nodes => nodes.map(node => node.value));
  assert.equal(options.length, 101);
  assert.ok(options.includes('materials-cloud-al-neutral'));
  for (const entry of manifest.publicAvailability.withheld) assert.ok(!options.includes(entry.id));
  await page.selectOption('#orbital-dataset', 'materials-cloud-al-neutral');
  assert.equal(await page.locator('#orbital-field option').count(), 1);
  const cafes = manifest.datasets.find(dataset => dataset.providerId === 'cafes-qm9-spatial');
  await page.selectOption('#orbital-dataset', cafes.id);
  assert.equal(await page.locator('#orbital-field option').count(), cafes.fields.length);
  assert.deepEqual(requestedFields, [], 'selection must not fetch any field payload');
  console.log(JSON.stringify({ source: identity.sourceCommit, run: identity.workflowRunId, attempt: identity.workflowRunAttempt,
    datasets: 101, fields: 9338, withheld: 8, scope: 'electronic profile and actual viewer selection UI; no field rendering or full-site build' }));
} finally {
  await browser?.close();
  if (server) await new Promise(resolve => server.close(resolve));
  assert.equal(path.dirname(root), path.resolve(os.tmpdir()));
  assert.ok(path.basename(root).startsWith('crystal-public-browser-'));
  rmSync(root, { recursive: true, force: true });
}
