import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdirSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { assertHostedEnvironment } from './acquisition.mjs';
import { assertNoRootExtensions } from './bootstrap-policy.mjs';

assertHostedEnvironment(); assertNoRootExtensions(process.cwd());
assert.equal(process.env.DATAVIEWER_READINESS_BOUND, 'true');
assert.equal(process.env.GITHUB_REPOSITORY, 'wowo515151/crystal-developer');
assert.equal(process.env.GITHUB_REF, 'refs/heads/main');
assert.equal(process.env.GITHUB_RUN_ATTEMPT, '1');
assert.match(process.env.GITHUB_SHA ?? '', /^[a-f0-9]{40}$/);

const target = Object.freeze({ run: '51440325522', commit: 'e30a1204735b954ab3e319a6eb49501094c76a78',
  artifact: '17708556861', releaseSHA256: '2521393fa3d2db11b7e9379aec5571200719fa8932da7791d5670ee785bcc53e',
  inventorySHA256: '0523240f8dad9027fbf5903f41ce779c9fdce8c844c2844b92f44a0a23a9f976',
  origin: 'https://wowo515151.github.io/crystal-developer/' });
const sha = bytes => createHash('sha256').update(bytes).digest('hex');
const selectedHeaders = ['content-security-policy', 'x-frame-options', 'cross-origin-opener-policy',
  'cross-origin-embedder-policy', 'cross-origin-resource-policy', 'x-content-type-options'];
const headerRecord = headers => Object.fromEntries(selectedHeaders.map(name => {
  const value = headers.get(name); return [name, value === null ? null : value.length <= 4096 ? value : 'OVERSIZE_' + value.length];
}));
const report = { schema: 1, state: 'running', scope: 'one actual-origin response and cross-origin frame observation',
  verifierCommit: process.env.GITHUB_SHA, verifierRun: process.env.GITHUB_RUN_ID, target,
  profile: { engine: 'hosted-chromium', contexts: 1, credentials: false, privateStorage: false,
    siteWrites: false, deployment: false, solverExecution: false },
  limitations: ['One Chromium engine, one exact release, one top-level loopback host.',
    'Records this browser response and frame outcome only; no general anti-clickjacking or header-security qualification.'] };
const save = () => { mkdirSync('cd079-frame-boundary-evidence', { recursive: true });
  writeFileSync('cd079-frame-boundary-evidence/report.json', JSON.stringify(report, null, 2) + '\n'); };
const readBounded = async (relative, maxBytes) => {
  assert.match(relative, /^[A-Za-z0-9_./-]+$/); assert.ok(relative.startsWith('site-') || relative === 'index.html');
  const url = new URL(relative, target.origin); assert.ok(url.href.startsWith(target.origin));
  const response = await fetch(url, { redirect: 'error', cache: 'no-store', credentials: 'omit', signal: AbortSignal.timeout(45000) });
  assert.equal(response.status, 200); assert.equal(response.url, url.href);
  const chunks = []; let bytes = 0;
  for await (const chunk of response.body) { bytes += chunk.length; assert.ok(bytes <= maxBytes); chunks.push(chunk); }
  const body = Buffer.concat(chunks), headers = response.headers;
  return { body, headers: headerRecord(headers), contentType: headers.get('content-type') };
};
let browser, context, server;
try {
  const releaseResponse = await readBounded('site-release.json', 8 * 1024 * 1024);
  const inventoryResponse = await readBounded('site-inventory.json', 8 * 1024 * 1024);
  assert.equal(sha(releaseResponse.body), target.releaseSHA256); assert.equal(sha(inventoryResponse.body), target.inventorySHA256);
  const release = JSON.parse(releaseResponse.body), inventory = JSON.parse(inventoryResponse.body);
  for (const item of [release, inventory]) {
    assert.equal(item.schema, 1); assert.equal(item.source.repository, 'wowo515151/crystal-developer');
    assert.equal(item.source.ref, 'refs/heads/main'); assert.equal(item.source.commit, target.commit);
    assert.equal(item.source.workflowRunId, target.run); assert.equal(item.source.workflowRunAttempt, '1');
  }
  assert.equal(release.routes.basePath, '/crystal-developer/'); assert.equal(release.nativeBuild.profile, 'r1');
  assert.equal(inventory.release, 'site-release.json'); assert.deepEqual(inventory.excluded, ['site-inventory.json']);
  assert.equal(inventory.files.length + 1, 965);
  const index = inventory.files.find(item => item.path === 'index.html'); assert.ok(index);
  const indexResponse = await readBounded('index.html', index.bytes + 1);
  assert.equal(indexResponse.body.length, index.bytes); assert.equal(sha(indexResponse.body), index.sha256);
  assert.match(indexResponse.contentType ?? '', /^text\/html\b/i);
  const indexHTML = indexResponse.body.toString('utf8');
  report.binding = { releaseId: release.nativeBuild.releaseId, releaseSHA256: sha(releaseResponse.body),
    inventorySHA256: sha(inventoryResponse.body), indexSHA256: sha(indexResponse.body), indexResponsePolicy: indexResponse.headers,
    indexMetaCsp: indexHTML.match(/<meta[^>]+http-equiv=["']Content-Security-Policy["'][^>]+content=["']([^"']*)["']/i)?.[1] ?? null,
    inventoryFiles: inventory.files.length + 1 };
  save();

  server = createServer((request, response) => {
    if (request.method !== 'GET' || request.url !== '/') { response.writeHead(404); response.end(); return; }
    response.writeHead(200, { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store',
      'content-security-policy': "default-src 'none'; frame-src https://wowo515151.github.io; object-src 'none'; base-uri 'none'",
      'x-content-type-options': 'nosniff' });
    response.end('<!doctype html><html><head><meta charset="utf-8"><title>CD-079 boundary host</title></head><body></body></html>');
  });
  await new Promise((resolve, reject) => { server.once('error', reject); server.listen(0, '127.0.0.1', resolve); });
  const address = server.address(); assert.ok(address && typeof address === 'object' && Number.isInteger(address.port));
  const localOrigin = 'http://127.0.0.1:' + address.port, targetURL = target.origin + '?cd079-frame=' + target.commit;
  const { chromium } = await import('@playwright/test'); browser = await chromium.launch({ headless: true });
  report.profile.browserVersion = browser.version(); context = await browser.newContext({ viewport: { width: 800, height: 600 }, serviceWorkers: 'block' });
  const page = await context.newPage(), externalRequestOrigins = new Set();
  await context.route('**/*', route => {
    const url = new URL(route.request().url());
    if (url.origin === localOrigin || (url.origin === new URL(target.origin).origin && url.pathname.startsWith('/crystal-developer/'))) {
      return route.continue();
    }
    externalRequestOrigins.add(url.origin); return route.abort();
  });
  const frame = report.frame = { targetStatus: null, targetResponsePolicy: null, loadEvent: false,
    targetLocationObserved: false, targetFramePresent: false, browserPolicyDiagnostic: null, result: 'unclassified' };
  let resolveTargetFrame;
  const targetFrameSeen = new Promise(resolve => { resolveTargetFrame = resolve; });
  page.on('response', response => {
    if (response.url() !== targetURL) return;
    frame.targetStatus = response.status(); const headers = new Headers(response.headers());
    frame.targetResponsePolicy = headerRecord(headers); save();
  });
  page.on('console', message => {
    if (message.type() !== 'error') return;
    const value = message.text();
    if (/x-frame-options/i.test(value)) frame.browserPolicyDiagnostic = 'X_FRAME_OPTIONS_BLOCK';
    else if (/frame-ancestors/i.test(value)) frame.browserPolicyDiagnostic = 'CSP_FRAME_ANCESTORS_BLOCK';
    if (frame.browserPolicyDiagnostic) save();
  });
  await page.exposeFunction('__cd079RecordTargetFrame', value => {
    if (value === targetURL) { frame.targetLocationObserved = true; resolveTargetFrame(true); save(); }
  });
  await page.addInitScript(expectedTargetURL => {
    if (location.href === expectedTargetURL) void window.__cd079RecordTargetFrame(location.href).catch(() => {});
  }, targetURL);
  await page.goto(localOrigin + '/', { waitUntil: 'load', timeout: 10000 });
  frame.loadEvent = await page.evaluate(url => new Promise(resolve => {
    const child = document.createElement('iframe'); child.title = 'CD-079 isolated publication boundary observation';
    const timer = setTimeout(() => resolve(false), 10000);
    child.addEventListener('load', () => { clearTimeout(timer); resolve(true); }, { once: true });
    child.addEventListener('error', () => { clearTimeout(timer); resolve(false); }, { once: true });
    child.src = url; document.body.append(child);
  }), targetURL);
  const scriptObserved = await Promise.race([targetFrameSeen, new Promise(resolve => setTimeout(() => resolve(false), 3000))]);
  const targetFrame = page.frames().find(item => item !== page.mainFrame() && item.url() === targetURL);
  frame.targetLocationObserved ||= scriptObserved === true; frame.targetFramePresent = Boolean(targetFrame);
  frame.result = frame.targetLocationObserved && frame.targetFramePresent ? 'target-document-observed-in-cross-origin-frame'
    : frame.browserPolicyDiagnostic ? 'browser-reported-frame-policy-block'
      : frame.loadEvent ? 'frame-load-event-with-target-document-unconfirmed' : 'no-frame-load-observed-within-bound';
  report.externalRequestOrigins = [...externalRequestOrigins].sort();
  report.profile.frameHost = 'ephemeral 127.0.0.1 origin; public project origin is cross-origin';
  report.state = frame.targetStatus === 200 || frame.targetStatus === 304 ? 'observed' : 'inconclusive'; save();
} catch (error) {
  report.state = 'failed'; report.error = { name: error?.name === 'AssertionError' ? 'AssertionError' : 'Error',
    code: typeof error?.code === 'string' && /^[A-Z][A-Z0-9_]{0,63}$/.test(error.code) ? error.code : 'UNCLASSIFIED' };
  save(); throw new Error('CD-079 bounded frame-boundary observation failed; inspect sanitized JSON evidence.');
} finally {
  await context?.close().catch(() => {}); await browser?.close().catch(() => {});
  if (server?.listening) await new Promise(resolve => server.close(() => resolve()));
}
