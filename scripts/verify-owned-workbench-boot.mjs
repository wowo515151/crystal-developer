// Hosted stock-Chrome startup only. The application and server are unmodified.
import { createHash } from 'node:crypto';
import { spawn, execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, realpathSync, rmSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { buildOwnedWorkbench } from './build-owned-workbench.mjs';
import { verifyHostedWorkbenchBuild } from './verify-owned-workbench-build.mjs';
import { ownedWorkbenchPort } from './serve-owned-workbench.mjs';

const check = (condition, message) => { if (!condition) throw new Error(message); };
const hash = bytes => createHash('sha256').update(bytes).digest('hex');
const expected = process.env.EXPECTED_SHA ?? '', probe = process.env.PROBE_ID ?? '';
check(process.env.GITHUB_ACTIONS === 'true' && process.env.GITHUB_REPOSITORY === 'wowo515151/crystal-developer' &&
  /^[a-f0-9]{40}$/.test(expected) && process.env.GITHUB_SHA === expected &&
  /^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/.test(probe) &&
  process.env.GITHUB_RUN_ATTEMPT === '1' && process.versions.node === '24.22.3' &&
  process.env.ImageVersion === '20261129.29.1', 'Hosted identity mismatch');
const profilePath = 'solver-pipeline/hosted-owned-boot/profile.json';
const profile = JSON.parse(readFileSync(profilePath, 'utf8'));
for (const item of [...profile.files, ...profile.assets]) check(hash(readFileSync(item.path)) === item.sha256, 'Source pin mismatch');
const chrome = '/opt/google/chrome/google-chrome';
check(execFileSync(chrome, ['--version'], { encoding: 'utf8', timeout: 15000 }).trim() ===
  'Google Chrome 158.0.8127.88', 'Chrome identity mismatch');
const temp = mkdtempSync(join(process.env.RUNNER_TEMP, 'owned-boot-'));
const cleanup = { chromeExitObserved: false, chromeGroupSignal: null, serverExitObserved: false, tempRemoved: false };
let server, browser, report;
const waitExit = child => new Promise(resolve => {
  if (!child || child.exitCode !== null || child.signalCode !== null) { resolve(true); return; }
  const timer = setTimeout(() => resolve(false), 3000);
  child.once('exit', () => { clearTimeout(timer); resolve(true); });
});
try {
  const built = buildOwnedWorkbench(join(temp, 'build'));
  const { variant, files, bytes } = verifyHostedWorkbenchBuild(built, profile.buildManifestSHA256);
  server = spawn(process.execPath, ['scripts/serve-owned-workbench.mjs', built.output, built.manifestSHA256],
    { stdio: ['ignore', 'pipe', 'pipe'] });
  const ready = await new Promise((resolve, reject) => {
    let text = '';
    const timer = setTimeout(() => reject(Error('Server startup timeout')), 5000);
    server.once('error', error => { clearTimeout(timer); reject(error); });
    server.once('exit', () => { clearTimeout(timer); reject(Error('Server exited before readiness')); });
    server.stdout.on('data', chunk => {
      text += chunk;
      if (text.includes('\n')) {
        clearTimeout(timer);
        try { resolve(JSON.parse(text.trim())); } catch (error) { reject(error); }
      }
    });
  });
  const url = 'http://127.0.0.1:' + ownedWorkbenchPort + '/crystal-developer/';
  check(ready.url === url && ready.files === files && ready.bytes === bytes &&
    ready.manifestSHA256 === built.manifestSHA256, 'Server identity');
  // No injected page, script, response or CSP. The dead local proxy and resolver
  // prevent external access. The only bypass is the real loopback server.
  browser = spawn(chrome, ['--headless', '--no-first-run', '--no-default-browser-check',
    '--disable-background-networking', '--disable-component-update', '--disable-sync', '--disable-extensions', '--disable-gpu',
    '--proxy-server=http://127.0.0.1:9', '--proxy-bypass-list=127.0.0.1',
    '--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE 127.0.0.1',
    '--user-data-dir=' + join(temp, 'chrome'), '--timeout=15000', '--virtual-time-budget=2000', '--dump-dom', url],
    { detached: true, stdio: ['ignore', 'pipe', 'pipe'] });
  const dom = await new Promise((resolve, reject) => {
    const chunks = []; let size = 0, diagnostic = '';
    const timer = setTimeout(() => reject(Error('Chrome timeout')), 60000);
    browser.once('error', error => { clearTimeout(timer); reject(error); });
    browser.stderr.on('data', chunk => { diagnostic = (diagnostic + chunk.toString()).slice(-4096); });
    browser.stdout.on('data', chunk => {
      size += chunk.length;
      if (size > 8 * 1024 * 1024) { clearTimeout(timer); reject(Error('DOM size limit')); return; }
      chunks.push(chunk);
    });
    browser.once('close', code => {
      clearTimeout(timer);
      if (code !== 0) reject(Error(/No usable sandbox|Failed to move to new namespace/i.test(diagnostic) ? 'Chrome sandbox unavailable' : 'Chrome exit ' + code));
      else resolve(Buffer.concat(chunks).toString('utf8'));
    });
  });
  const prefixes = ['workbench-chain-a-', 'workbench-chain-d-', 'workbench-chain-e-', 'workbench-chain-f-',
    'workbench-chain-thermal-', 'workbench-chain-ceramic-', 'workbench-chain-zt-', 'workbench-chain-slme-',
    'workbench-campaign-', 'workbench-chain-a-graph-'];
  const mounts = prefixes.map(prefix => ({ prefix, run: dom.includes('id="' + prefix + 'run"'),
    status: dom.includes('id="' + prefix + 'status"') }));
  check(mounts.every(item => item.run && item.status), 'Initial view mount missing');
  check(/id="workbench-chain-f-status"[^>]*>Source studies loaded\./.test(dom) &&
    /id="workbench-chain-a-status"[^>]*>No retained capture\./.test(dom) &&
    dom.includes('name="a.label"') && dom.includes('name="b.label"') &&
    /id="project-state"[^>]*>No project open\./.test(dom) &&
    /id="status"[^>]*>Ready\./.test(dom), 'Initial control state missing');
  report = { sourceCommit: expected, probe, runId: process.env.GITHUB_RUN_ID, node: process.versions.node,
    imageVersion: process.env.ImageVersion, chrome: '158.0.8127.88', profileSHA256: hash(readFileSync(profilePath)),
    buildManifestSHA256: built.manifestSHA256, variant, buildFiles: built.files, origin: url, mounts,
    domSHA256: hash(dom), domBytes: Buffer.byteLength(dom), initialControls: true, sourceStudiesLoaded: true,
    scope: 'Unmodified documented loopback host and stock Chrome startup only. No user actions, provider access, project operations, scientific runs or visual qualification.' };
} finally {
  if (browser?.pid) {
    try { process.kill(-browser.pid, 'SIGKILL'); cleanup.chromeGroupSignal = 'sent'; }
    catch (error) { cleanup.chromeGroupSignal = error.code === 'ESRCH' ? 'group-absent' : 'failed'; }
    cleanup.chromeExitObserved = await waitExit(browser);
  }
  if (server) {
    if (server.exitCode === null && server.signalCode === null) server.kill('SIGTERM');
    cleanup.serverExitObserved = await waitExit(server);
    if (!cleanup.serverExitObserved) { server.kill('SIGKILL'); cleanup.serverExitObserved = await waitExit(server); }
  }
  const actual = realpathSync(temp), parent = realpathSync(process.env.RUNNER_TEMP);
  check(dirname(actual) === parent && actual.startsWith(resolve(parent, 'owned-boot-')), 'Temporary containment');
  rmSync(actual, { recursive: true, force: true }); cleanup.tempRemoved = true;
  console.log('OWNED_BOOT_CLEANUP=' + JSON.stringify(cleanup));
}
check(cleanup.chromeExitObserved && cleanup.chromeGroupSignal !== 'failed' && cleanup.serverExitObserved && cleanup.tempRemoved,
  'Cleanup unconfirmed');
console.log('OWNED_BOOT_RESULT=' + JSON.stringify({ ...report, cleanup }));
