// Hosted static serving check. No browser, application execution, or provider requests.
import { createHash } from 'node:crypto';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { mkdtempSync, readFileSync, realpathSync, rmSync, mkdirSync, writeFileSync, symlinkSync } from 'node:fs';
import { request } from 'node:http';
import { dirname, join, resolve } from 'node:path';
import { buildOwnedWorkbench } from './build-owned-workbench.mjs';
import { verifyHostedWorkbenchBuild } from './verify-owned-workbench-build.mjs';
import { createOwnedWorkbenchServer, ownedServingLimits, ownedWorkbenchPort } from './serve-owned-workbench.mjs';
import { createOwnedWorkbenchRunReceipt } from './owned-workbench-run-receipt.mjs';

const check = (condition, message) => { if (!condition) throw new Error(message); };
const hash = bytes => createHash('sha256').update(bytes).digest('hex');
const expected = process.env.EXPECTED_SHA ?? '', probe = process.env.PROBE_ID ?? '';
const expectedProfileSHA256 = process.env.EXPECTED_PROFILE_SHA256 ?? '';
check(process.env.GITHUB_ACTIONS === 'true' && process.env.GITHUB_REPOSITORY === 'wowo515151/crystal-developer' &&
  /^[a-f0-9]{40}$/.test(expected) && process.env.GITHUB_SHA === expected &&
  /^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/.test(probe) &&
  process.env.GITHUB_RUN_ATTEMPT === '1' && process.versions.node === '24.22.3' &&
  process.env.ImageVersion === '20261129.29.1', 'Hosted identity mismatch');
const profilePath = 'solver-pipeline/hosted-owned-serving/profile.json';
const profile = JSON.parse(readFileSync(profilePath, 'utf8'));
const profileSHA256 = hash(readFileSync(profilePath));
check(profileSHA256 === expectedProfileSHA256, 'Hosted profile receipt pin mismatch');
for (const item of [...profile.files, ...profile.assets]) check(hash(readFileSync(item.path)) === item.sha256, 'Source pin mismatch');
const temp = mkdtempSync(join(process.env.RUNNER_TEMP, 'owned-serving-'));
const cleanup = { serverClosed: false, cliClosed: false, tempRemoved: false };
let server, child, report;
const listen = server => new Promise((resolve, reject) => {
  server.once('error', reject); server.listen(0, '127.0.0.1', resolve);
});
const get = (port, path, method = 'GET', host = '127.0.0.1:' + port) => new Promise((resolve, reject) => {
  const req = request({ hostname: '127.0.0.1', port, path, method, headers: { Host: host } }, res => {
    const chunks = []; res.on('data', chunk => chunks.push(chunk));
    res.on('end', () => resolve({ status: res.statusCode, headers: res.headers, body: Buffer.concat(chunks) }));
  });
  req.setTimeout(5000, () => req.destroy(Error('Request timeout'))); req.on('error', reject); req.end();
});
const rejects = (fn, message) => { let rejected = false; try { fn(); } catch { rejected = true; } check(rejected, message); };
try {
  const built = buildOwnedWorkbench(join(temp, 'build'));
  const manifestBytes = readFileSync(join(built.output, 'workbench-build.json'));
  const { manifest, variant, files, bytes } = verifyHostedWorkbenchBuild(built, profile.buildManifestSHA256, profile.activeBuildVariants);
  check(hash(manifestBytes) === built.manifestSHA256, 'Manifest changed before serving');
  const serving = createOwnedWorkbenchServer(built.output, built.manifestSHA256); server = serving.server;
  check(serving.files === files && serving.bytes === bytes, 'Server inventory mismatch');
  await listen(server);
  const port = server.address().port;
  for (const item of manifest.files) {
    const response = await get(port, '/crystal-developer/' + item.path);
    check(response.status === 200 && response.body.length === item.bytes && hash(response.body) === item.sha256 &&
      response.headers['x-content-type-options'] === 'nosniff' && response.headers['cache-control'] === 'no-store' &&
      response.headers['content-security-policy'] === "default-src 'self'; script-src 'self'; connect-src 'self' https://pubchem.ncbi.nlm.nih.gov https://www.crystallography.net https://nomad-lab.eu; style-src 'self'; object-src 'none'; base-uri 'none'; frame-ancestors 'none'", 'Route binding');
    if (/\.(m?js)$/.test(item.path)) check(response.headers['content-type'].startsWith('text/javascript'), 'JavaScript MIME');
    if (item.path.endsWith('.json')) check(response.headers['content-type'] === 'application/json', 'JSON MIME');
  }
  const home = await get(port, '/crystal-developer/'), head = await get(port, '/crystal-developer/', 'HEAD');
  check(home.status === 200 && hash(home.body) === manifest.files.find(x => x.path === 'index.html').sha256 &&
    head.status === 200 && head.body.length === 0, 'Home or HEAD');
  child = spawn(process.execPath, ['scripts/serve-owned-workbench.mjs', built.output, built.manifestSHA256],
    { stdio: ['ignore', 'pipe', 'pipe'] });
  const ready = await new Promise((resolve, reject) => {
    let output = '';
    const timer = setTimeout(() => reject(Error('CLI startup timeout')), 5000);
    child.once('error', error => { clearTimeout(timer); reject(error); });
    child.once('exit', () => { clearTimeout(timer); reject(Error('CLI exited before readiness')); });
    child.stdout.on('data', chunk => {
      output += chunk;
      if (output.includes('\n')) {
        clearTimeout(timer);
        try { resolve(JSON.parse(output.trim())); } catch (error) { reject(error); }
      }
    });
  });
  check(ready.url === 'http://127.0.0.1:' + ownedWorkbenchPort + '/crystal-developer/' &&
    ready.manifestSHA256 === built.manifestSHA256 && ready.files === files && ready.bytes === bytes &&
    (await get(ownedWorkbenchPort, '/crystal-developer/')).status === 200, 'CLI binding');
  for (const path of ['/workbench-build.json', '/crystal-developer/workbench-build.json']) {
    for (const method of ['GET','HEAD']) {
      const response = await get(port, path, method);
      check(response.status === 200 && response.headers['content-type'] === 'application/json' &&
        response.headers['cache-control'] === 'no-store' && response.headers['x-content-type-options'] === 'nosniff' &&
        (method === 'HEAD' ? response.body.length === 0 : response.body.equals(manifestBytes)),
        'Manifest response mismatch: ' + method + ' ' + path);
    }
  }
  for (const [path, method, host] of [
    ['/crystal-developer/../LICENSE'], ['/crystal-developer/index.html?x=1'], ['/unknown.json'],
    ['/crystal-developer/unknown.json','HEAD'], ['/workbench-build.json?x=1'],
    ['/crystal-developer/', 'POST'], ['/crystal-developer/', 'GET', 'example.invalid']
  ]) check((await get(port, path, method, host)).status === 404, 'Unlisted request accepted');
  rejects(() => createOwnedWorkbenchServer(built.output, '0'.repeat(64)), 'Wrong manifest hash accepted');
  const fixture = join(temp, 'fixture'); mkdirSync(fixture);
  const paths = ['index.html', 'apps/web/owned-workbench/entry.mjs'];
  const rows = paths.map(path => {
    const target = join(fixture, path), body = Buffer.from('authored static fixture ' + path);
    mkdirSync(dirname(target), { recursive: true }); writeFileSync(target, body);
    return { path, bytes: body.length, sha256: hash(body) };
  });
  const writeManifest = files => {
    const body = Buffer.from(JSON.stringify({ version: 1, files }));
    writeFileSync(join(fixture, 'workbench-build.json'), body); return hash(body);
  };
  for (const files of [[...rows, rows[0]], [...rows, { ...rows[0], path: '../outside.html' }],
    [...rows, { ...rows[0], path: 'apps/web/oversized.html', bytes: ownedServingLimits.bytes + 1 }]]) {
    const sha = writeManifest(files);
    rejects(() => createOwnedWorkbenchServer(fixture, sha), 'Invalid manifest accepted');
  }
  let sha = writeManifest([{ ...rows[0], sha256: '0'.repeat(64) }, rows[1]]);
  rejects(() => createOwnedWorkbenchServer(fixture, sha), 'Changed artifact accepted');
  const link = join(fixture, 'apps/web/link.mjs');
  symlinkSync(join(fixture, 'apps/web/owned-workbench/entry.mjs'), link);
  sha = writeManifest([...rows, { ...rows[1], path: 'apps/web/link.mjs' }]);
  rejects(() => createOwnedWorkbenchServer(fixture, sha), 'Artifact symlink accepted');
  report = { sourceCommit: expected, probe, runId: process.env.GITHUB_RUN_ID, node: process.versions.node,
    imageVersion: process.env.ImageVersion, profileSHA256,
    buildManifestSHA256: built.manifestSHA256, variant, buildFiles: built.files, servedFiles: serving.files,
    servedBytes: serving.bytes, limits: ownedServingLimits, checked: ['all pinned routes', 'MIME and headers',
      'home and HEAD', 'stable loopback CLI', 'unlisted requests', 'manifest root and project GET/HEAD',
      'manifest hash', 'duplicate and traversal', 'size', 'artifact hash', 'symlink'] };
} finally {
  if (child && child.exitCode === null && child.signalCode === null) {
    const exited = once(child, 'exit');
    child.kill('SIGTERM');
    const timeout = setTimeout(() => child.kill('SIGKILL'), 2000);
    try { await exited; } finally { clearTimeout(timeout); }
  }
  cleanup.cliClosed = Boolean(child && (child.exitCode !== null || child.signalCode !== null));
  if (server?.listening) {
    server.closeAllConnections();
    await new Promise(resolve => server.close(() => { cleanup.serverClosed = true; resolve(); }));
  }
  const actual = realpathSync(temp), parent = realpathSync(process.env.RUNNER_TEMP);
  check(dirname(actual) === parent && actual.startsWith(resolve(parent, 'owned-serving-')), 'Temporary containment');
  rmSync(actual, { recursive: true, force: true }); cleanup.tempRemoved = true;
}
check(cleanup.serverClosed && cleanup.cliClosed && cleanup.tempRemoved, 'Cleanup unconfirmed');
const receipt = createOwnedWorkbenchRunReceipt({ sourceCommit: report.sourceCommit, expectedSHA: expected,
  profileSHA256: report.profileSHA256, expectedProfileSHA256, probe: report.probe, runId: report.runId,
  buildManifestSHA256: report.buildManifestSHA256, phaseScope: ['static-serving'], resultStatus: 'passed' });
console.log('OWNED_SERVING_RESULT=' + JSON.stringify({ ...report, cleanup,
  scope: 'Static loopback serving only; no browser or provider qualification.', receipt }));
