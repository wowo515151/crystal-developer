// Fixed GitHub-only post-format cohort. Child output is discarded; only the
// explicitly projected, bounded IPC result can be printed by the parent.
import { fork, execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { readFileSync, mkdtempSync, realpathSync, rmSync, writeFileSync, existsSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const check = (v, code) => { if (!v) throw Object.assign(Error(code), { code }); };
const sha = b => createHash('sha256').update(b).digest('hex');
const expected = process.env.EXPECTED_SHA ?? '', probe = process.env.PROBE_ID ?? '';
const profilePath = 'solver-pipeline/hosted-chain-b-live-post-format/profile.json';
check(process.env.GITHUB_ACTIONS === 'true' && process.env.RUNNER_ENVIRONMENT === 'github-hosted' &&
  process.env.RUNNER_OS === 'Linux' && process.env.GITHUB_REPOSITORY === 'wowo515151/crystal-developer' &&
  process.env.GITHUB_REF === 'refs/heads/main' && process.env.GITHUB_RUN_ATTEMPT === '1' &&
  process.env.GITHUB_WORKFLOW_REF === 'wowo515151/crystal-developer/.github/workflows/hosted-chain-b-live-post-format.yml@refs/heads/main' &&
  /^[0-9a-f]{40}$/.test(expected) && process.env.GITHUB_SHA === expected &&
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/.test(probe) &&
  process.version === 'v24.22.3' && process.env.ImageVersion === '20261129.29.1' &&
  !process.env.NODE_OPTIONS && !process.env.NODE_PATH, 'HOST');
check(execFileSync('git', ['rev-parse','HEAD'], { encoding: 'utf8' }).trim() === expected, 'HEAD');
const profileBytes = readFileSync(profilePath), profile = JSON.parse(profileBytes), seen = new Set();
for (const p of profile.files) {
  check(!seen.has(p.path) && sha(readFileSync(p.path)) === p.sha256 &&
    execFileSync('git', ['rev-parse','HEAD:' + p.path], { encoding: 'utf8' }).trim() === p.gitBlob, 'PIN');
  seen.add(p.path);
}
check(profile.version === 1 && profile.files.length === 34 && profile.assets.length === 0 && seen.has('scripts/verify-chain-b-live-post-format.mjs'), 'PROFILE');

if (process.argv.length === 2) {
  const child = fork(fileURLToPath(import.meta.url), ['--bounded-child'], {
    execArgv: ['--experimental-strip-types'], stdio: ['ignore','ignore','ignore','ipc']
  });
  let message, phase = 'child-start', requestEntries = [0,0], timedOut = false;
  const timer = setTimeout(() => { timedOut = true; child.kill('SIGTERM'); }, 240000);
  child.on('message', data => {
    if (data?.type === 'progress' && ['setup','stage-runtime','live-acquisition','fetch-962','fetch-297','cleanup'].includes(data.phase)) {
      phase = data.phase;
      if (phase === 'fetch-962') requestEntries[0]++;
      if (phase === 'fetch-297') requestEntries[1]++;
    } else if (data?.type === 'result') message = data;
  });
  child.once('error', () => { timedOut = true; });
  child.once('exit', (code, signal) => {
    clearTimeout(timer);
    const ok = !timedOut && code === 0 && signal === null && message?.ok === true &&
      message.clean === true && Array.isArray(message.rows) && message.rows.length === 2 &&
      message.rows[0].cid === '962' && message.rows[1].cid === '297';
    if (!ok) {
      console.log('CHAIN_B_POST_FORMAT_FAILURE=' + JSON.stringify({ phase, requestEntries, clean: message?.clean === true,
        code: timedOut ? 'CHILD_TIMEOUT' : 'CHILD_FAILED' }));
      process.exitCode = 1;
    } else {
      console.log('CHAIN_B_POST_FORMAT_RESULT=' + JSON.stringify(message));
    }
  });
} else {
  check(process.argv.length === 3 && process.argv[2] === '--bounded-child' && typeof process.send === 'function', 'CHILD');
  await childRun();
}

async function childRun() {
  const progress = phase => new Promise((resolve, reject) => process.send({ type: 'progress', phase }, error => error ? reject(error) : resolve()));
  await progress('setup');
  const { stageSolverPackages } = await import('./stage-solver-packages.mjs');
  const { acquireSelectedChainACohort } = await import('../packages/chains/src/chain-a-data.ts');
  const { loadPubChemMolecule } = await import('../apps/web/owned-workbench/pubchem-lookup.mjs');
  const { diagnoseCapturedChainBPreflight, selectCapturedChainBCandidate } = await import('../packages/chains/src/chain-b-study.ts');
  const { runNativeCapturedChainB, capturedChainBNativeSnapshot } = await import('../apps/headless/src/native-chain-b-host.mjs');
  const { canonical } = await import('../packages/imports/src/json.ts');
  const hash = value => sha(canonical(value));
  const digest = value => typeof value === 'string' && /^[a-f0-9]{64}$/.test(value) ? value : null;
  const spec = JSON.parse(readFileSync('solver-pipeline/packages.json')).packages.find(p => p.name === 'openchemlib');
  check(spec.version === '9.26.0' && spec.license === 'BSD-3-Clause' &&
    spec.url === 'https://registry.npmjs.org/openchemlib/-/openchemlib-9.26.0.tgz' &&
    spec.integrity === 'sha512-pbB641c9ykhZC8eRjqQzaaYhMOWiyp2RTsZo/fvgw7fie6fvMkgzsSvK+6/ERSOTZzyZ4X8ukhJG/MxI7aGFMA==', 'OCL');
  const prefix = 'chain-b-post-format-', temp = mkdtempSync(join(process.env.RUNNER_TEMP, prefix));
  const assets = resolve('assets/solvers'), evidence = resolve('dataviewer-evidence/solver-packages.json');
  check(!existsSync(assets) && !existsSync(evidence), 'COLLISION');
  let result, clean = false;
  try {
    await progress('stage-runtime');
    const manifest = join(temp, 'manifest.json');
    writeFileSync(manifest, JSON.stringify({ schema: 1, packages: [spec] }));
    const staged = await stageSolverPackages(resolve('.'), manifest);
    check(staged.packages[0].archiveSHA256 === 'e0f1a844efa178e4000ecf22c88006fff55cc19e1ef374ccf8180fbf5bb946f2', 'ARCHIVE');
    const expectedMembers = {
      'package/dist/openchemlib.js': '2d7fb693bc4ee83dbc8d3a2fd3cd7edcc0195ac2af3b5daac948b4f99cede4b3',
      'package/dist/resources.json': 'd2741130d5a5546aeebebc43eb3dac937881b04755fefe5925e4b228a56bee14',
      'package/LICENSE': '38dc3aed3def8cc4dd15ac879daa4af9b0d71af86fef82611ca1752497c6f464'
    };
    const members = staged.packages[0].files;
    check(members.length === 3 && members.every(f => expectedMembers[f.member] === f.sha256) &&
      new Set(members.map(f => f.member)).size === 3, 'MEMBERS');
    const cids = ['962','297'], observations = new Map(cids.map(cid => [cid, { requests: 0, blocked: 0, status: null, bytes: null, sha256: null }]));
    const load = async (cid, options) => loadPubChemMolecule(cid, { ...options, fetchImpl: async (url, init) => {
      const o = observations.get(cid);
      const allowed = 'https://pubchem.ncbi.nlm.nih.gov/rest/pug/compound/cid/' + cid + '/SDF?record_type=3d';
      if (!o || String(url) !== allowed || o.requests) { if (o) o.blocked++; throw Error('REQUEST_LIMIT'); }
      o.requests++;
      await progress('fetch-' + cid);
      const response = await fetch(url, init);
      o.status = response.status;
      const reader = response.clone().body?.getReader();
      if (!reader) throw Error('RESPONSE_STREAM');
      const chunks = []; let size = 0;
      try {
        while (true) {
          const { done, value } = await reader.read(); if (done) break;
          size += value.byteLength;
          if (size > 65536) { void reader.cancel().catch(() => {}); throw Error('RESPONSE_LIMIT'); }
          chunks.push(value);
        }
      } finally { reader.releaseLock(); }
      o.bytes = size; o.sha256 = sha(Buffer.concat(chunks));
      return response;
    } });
    await progress('live-acquisition');
    const cohort = await acquireSelectedChainACohort(cids, AbortSignal.timeout(120000), load);
    check(cohort.cids.join(',') === cids.join(',') && cohort.records.length === 2, 'DENOMINATOR');
    const rows = [];
    for (const record of cohort.records) {
      const row = { cid: record.cid, provider: observations.get(record.cid), capture: null, preflight: null, outcome: null, execution: null };
      rows.push(row);
      if ('unavailable' in record) {
        const code = ['CANCELLED','UNATTEMPTED','CAPTURE_LIMIT','not-found','missing-conformer','rate-limit','ACQUISITION_FAILED'].includes(record.unavailable.code)
          ? record.unavailable.code : 'ACQUISITION_FAILED';
        row.outcome = { kind: 'acquisition-unavailable', code }; continue;
      }
      row.capture = { textSHA256: digest(record.sha256), dimension: record.dimension === 3 ? 3 : record.dimension === 2 ? 2 : null,
        source: 'PubChem', rights: 'individual-source-terms-unverified', trust: 'caller-supplied-unverified' };
      const request = { version: 1, capture: record, options: { forceFieldTable: 'MMFF94', maxIterations: 1000, conformerCount: 2 } };
      let stage = 'preflight';
      try {
        const diagnostic = await diagnoseCapturedChainBPreflight(request);
        if (diagnostic.status !== 'ready') {
          row.outcome = { kind: 'preflight-unavailable', stage: diagnostic.stage, status: diagnostic.status, reason: diagnostic.reason }; continue;
        }
        const p = diagnostic.receipt;
        row.preflight = { captureSHA256: digest(p.captureSHA256), molBlockSHA256: digest(p.molBlockSHA256),
          graphSHA256: digest(p.graphSHA256), atomCount: p.atomCount, bondCount: p.bondCount };
        stage = 'execution';
        const native = await runNativeCapturedChainB(request);
        const artifact = native.evidence.result.outputs[0].artifact, v = artifact.value;
        row.execution = { trust: 'native-produced', scientificQualification: false, projectSHA256: sha(native.project),
          recordSHA256: digest(native.evidence.sha256), definitionSHA256: digest(native.evidence.result.definitionSHA256),
          inputsSHA256: digest(native.evidence.result.inputsSHA256), artifactSHA256: digest(artifact.sha256),
          ensembleSHA256: hash(v), outcome: v.outcome === 'succeeded' ? 'succeeded' : 'unavailable',
          attempts: v.attempts.map(a => ({ seed: a.seed, statusCode: a.statusCode,
            candidateSHA256: digest(a.candidateSHA256), coordinateSHA256: a.coordinatesAngstrom ? hash(a.coordinatesAngstrom) : null,
            energyDifference: Number.isFinite(a.generated?.energyDifference) ? a.generated.energyDifference : null })),
          selectedSeed: v.selectedSeed, selectedExportSHA256: null };
        if (v.selectedSeed !== null) {
          stage = 'selection';
          const selected = await selectCapturedChainBCandidate(native.project, v.selectedSeed);
          row.execution.selectedExportSHA256 = hash(selected);
        }
        row.outcome = { kind: v.selectedSeed === null ? 'no-admissible-candidate' : 'sampled-candidates' };
      } catch (error) {
        const code = ['VALIDATION_FAILED','DEPENDENCY_UNAVAILABLE','CANCELLED','OPERATOR_FAILED','RESOURCE_LIMIT'].includes(error?.code)
          ? error.code : 'UNSUPPORTED_OR_FAILED';
        row.outcome = { kind: stage + '-unavailable', code };
      }
    }
    const snapshot = capturedChainBNativeSnapshot();
    result = { sourceCommit: expected, runId: process.env.GITHUB_RUN_ID, probe, profileSHA256: sha(profileBytes),
      cids, rows, host: { workersStarted: snapshot.workersStarted, workersExited: snapshot.workersExited },
      scope: 'Fixed two-CID cohort; no raw source or coordinate publication; no physical or rights admission.' };
  } finally {
    await progress('cleanup');
    const actual = realpathSync(temp), parent = realpathSync(process.env.RUNNER_TEMP);
    check(dirname(actual) === parent && actual.startsWith(resolve(parent, prefix)), 'CONTAINMENT');
    rmSync(actual, { recursive: true, force: true });
    check(assets === resolve('assets/solvers') && evidence === resolve('dataviewer-evidence/solver-packages.json'), 'STAGE_PATH');
    if (existsSync(assets)) rmSync(assets, { recursive: true, force: true });
    if (existsSync(evidence)) rmSync(evidence);
    clean = true;
  }
  check(result && clean, 'RESULT');
  process.send({ type: 'result', ok: true, clean, ...result }, () => process.disconnect());
}
