import { createHash, randomBytes } from 'node:crypto';
import { execFileSync, spawn } from 'node:child_process';
import { mkdtempSync, readFileSync, realpathSync, rmSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { createChainFReplayServer } from './serve-chain-f-replay.mjs';

const check = (value, code) => { if (!value) throw Error(code); };
const sha = bytes => createHash('sha256').update(bytes).digest('hex');
const expected = process.env.EXPECTED_SHA ?? '', probe = process.env.PROBE_ID ?? '';
check(process.env.GITHUB_ACTIONS === 'true' && process.env.RUNNER_ENVIRONMENT === 'github-hosted' &&
  process.env.RUNNER_OS === 'Linux' && process.env.GITHUB_REPOSITORY === 'wowo515151/crystal-developer' &&
  process.env.GITHUB_REF === 'refs/heads/main' && process.env.GITHUB_RUN_ATTEMPT === '1' &&
  /^[0-9a-f]{40}$/.test(expected) && process.env.GITHUB_SHA === expected &&
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/.test(probe) &&
  process.version === 'v24.22.3' && process.env.ImageVersion === '20261129.29.1', 'HOST_IDENTITY');
check(execFileSync('git', ['rev-parse','HEAD'], { encoding: 'utf8' }).trim() === expected, 'HEAD');
const profilePath = 'solver-pipeline/hosted-chain-f-retained-replay/profile.json';
const profile = JSON.parse(readFileSync(profilePath));
for (const item of [...profile.files, ...profile.assets])
  check(sha(readFileSync(item.path)) === item.sha256 &&
    execFileSync('git', ['rev-parse','HEAD:' + item.path], { encoding: 'utf8' }).trim() === item.gitBlob, 'SOURCE_PIN');
const chrome = '/opt/google/chrome/google-chrome';
check(execFileSync(chrome, ['--version'], { encoding: 'utf8', timeout: 15000 }).trim() === 'Google Chrome 158.0.8127.88', 'CHROME');
const nonce = randomBytes(24).toString('hex');
let accept;
const outcome = new Promise(resolve => { accept = resolve; });
const server = await createChainFReplayServer({ fixtureNonce: nonce, report: accept });
const temp = mkdtempSync(join(process.env.RUNNER_TEMP, 'chain-f-replay-'));
let browser, timer, report, closed = false, exited = false;
try {
  await new Promise((resolve, reject) => { server.once('error', reject); server.listen(0, '127.0.0.1', resolve); });
  browser = spawn(chrome, ['--headless','--no-first-run','--no-default-browser-check','--disable-background-networking',
    '--disable-component-update','--disable-sync','--disable-extensions','--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE 127.0.0.1',
    '--user-data-dir=' + join(temp, 'chrome'),
    'http://127.0.0.1:' + server.address().port + '/?nonce=' + nonce], { detached: true, stdio: 'ignore' });
  const failed = new Promise((_, reject) => {
    browser.once('error', () => reject(Error('BROWSER_SPAWN')));
    browser.once('exit', () => reject(Error('BROWSER_EXIT')));
    timer = setTimeout(() => reject(Error('BROWSER_TIMEOUT')), 90000);
  });
  report = await Promise.race([outcome, failed]);
  check(report.ok === true && report.invalidPreserved && report.noRunDuringPreparation && report.changedPreviewRejected &&
    report.cases.length === 2 && report.cases.every((row, index) => row.study === 'synthetic:reference:pellet-' + (index ? 'b' : 'a') &&
      row.unknown === Boolean(index) && row.comparison === 'declared-values-match' &&
      /^[a-f0-9]{64}$/.test(row.parent) && /^[a-f0-9]{64}$/.test(row.fresh) && row.parent !== row.fresh), 'FIXTURE');
} finally {
  clearTimeout(timer);
  if (browser?.pid) {
    try { process.kill(-browser.pid, 'SIGKILL'); } catch (e) { if (e.code !== 'ESRCH') throw e; }
    if (browser.exitCode === null && browser.signalCode === null)
      await new Promise(resolve => { const limit = setTimeout(resolve, 3000); browser.once('exit', () => { clearTimeout(limit); resolve(); }); });
    exited = browser.exitCode !== null || browser.signalCode !== null;
  }
  if (server.listening) { server.closeAllConnections(); await new Promise(resolve => server.close(() => { closed = true; resolve(); })); }
  check(dirname(realpathSync(temp)) === realpathSync(process.env.RUNNER_TEMP), 'TEMP_CONTAINMENT');
  rmSync(temp, { recursive: true, force: true });
}
check(exited && closed, 'CLEANUP');
console.log('CHAIN_F_REPLAY_RESULT=' + JSON.stringify({ sourceCommit: expected, runId: process.env.GITHUB_RUN_ID,
  profileSHA256: sha(readFileSync(profilePath)), node: process.version, chrome: '158.0.8127.88', report,
  scope: 'Declared synthetic source-bound recalculation; runtime code not pinned; no physical or market qualification.', exited, closed }));
