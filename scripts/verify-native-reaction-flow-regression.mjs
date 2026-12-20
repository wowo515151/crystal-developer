import { createHash } from 'node:crypto';
import { mkdtempSync, readFileSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';

const sha = b => createHash('sha256').update(b).digest('hex');
const profile = JSON.parse(readFileSync('solver-pipeline/hosted-native-reaction-flow/profile.json','utf8'));
const check = (ok, message) => { if (!ok) throw Error(message); };
check(process.env.GITHUB_ACTIONS === 'true' && process.env.GITHUB_REPOSITORY === 'wowo515151/crystal-developer'
  && /^[0-9a-f]{40}$/.test(process.env.EXPECTED_SHA ?? '') && process.env.GITHUB_SHA === process.env.EXPECTED_SHA
  && /^[0-9a-f-]{36}$/.test(process.env.PROBE_ID ?? '') && process.env.GITHUB_RUN_ATTEMPT === '1'
  && /^[0-9]+$/.test(process.env.GITHUB_RUN_ID ?? '') && process.versions.node === '24.22.3', 'identity');
check(profile.version === 1 && profile.scope === 'native-reaction-flow-regression', 'profile');
const pins = new Set();
for (const row of profile.files) {
  check(/^[A-Za-z0-9_./-]+$/.test(row.path) && !row.path.startsWith('/') && !row.path.split('/').includes('..')
    && !pins.has(row.path) && sha(readFileSync(row.path)) === row.sha256, 'pin ' + row.path);
  pins.add(row.path);
}
check(pins.has('scripts/native-reaction-flow-regression.mjs'), 'entry');
const dir = mkdtempSync(join(tmpdir(), 'crystal-reaction-flow-')), receipt = join(dir, 'receipt.json');
let evidence = null;
try {
  const run = spawnSync(process.execPath, ['--experimental-strip-types','scripts/native-reaction-flow-regression.mjs'], {
    encoding:'utf8', timeout:60000, maxBuffer:1048576,
    env:{PATH:process.env.PATH ?? '', CRYSTAL_REGRESSION_RECEIPT:receipt}
  });
  if (run.status === 0) evidence = JSON.parse(readFileSync(receipt,'utf8'));
  else console.error(String(run.stderr ?? '').slice(0,8192));
  const passed = run.status === 0 && evidence?.state === 'passed' &&
    evidence.reactionChecks.length === 32 && evidence.flowChecks.length === 39;
  const result = { sourceCommit:process.env.GITHUB_SHA, run:process.env.GITHUB_RUN_ID,
    probe:process.env.PROBE_ID, profileSHA256:sha(readFileSync('solver-pipeline/hosted-native-reaction-flow/profile.json')),
    status:passed ? 'passed' : 'failed', exit:run.status, signal:run.signal, error:run.error?.code,
    evidence: evidence ?? (run.status !== 0 ? (() => { try { return JSON.parse(readFileSync(receipt,'utf8')); } catch { return null; } })() : null) };
  const text = JSON.stringify(result);
  check(Buffer.byteLength(text) <= 524288, 'receipt size');
  console.log('NATIVE_REACTION_FLOW_RESULT ' + text);
  if (!passed) process.exitCode = 1;
} finally { rmSync(dir, {recursive:true,force:true}); }
