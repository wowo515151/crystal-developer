import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
const sha = bytes => createHash('sha256').update(bytes).digest('hex');
const pins = {
  "dataviewer/solvers/adapters/rdkit-descriptors-contract.mjs": "67a21cb10c970cc62e319a8954faad962b442eed32b28e8e4cc1dd34f55ecf44",
  "tests/rdkit-v2000-optional-fields.test.mjs": "cd6abc9cb1ac6370c42a3357aa2fe21d05d213e494e335d93add43dced32cc8a"
};
const expected = process.env.EXPECTED_SHA;
const report = { scope: 'native-reduced-v2000-format', sourceCommit: expected, runId: process.env.GITHUB_RUN_ID,
  state: 'failed', files: Object.keys(pins).length,
  limits: 'Authored parser contract only; no live source, solver, or scientific qualification.' };
try {
  if (!(process.env.GITHUB_ACTIONS === 'true' && process.env.RUNNER_ENVIRONMENT === 'github-hosted' &&
    process.env.RUNNER_OS === 'Linux' && process.env.GITHUB_REPOSITORY === 'wowo515151/crystal-developer' &&
    process.env.GITHUB_REF === 'refs/heads/main' && process.env.GITHUB_RUN_ATTEMPT === '1' &&
    process.env.GITHUB_WORKFLOW_REF === 'wowo515151/crystal-developer/.github/workflows/native-v2000-format.yml@refs/heads/main' &&
    /^[a-f0-9]{40}$/.test(expected ?? '') && process.env.GITHUB_SHA === expected &&
    process.version === 'v24.22.3' && process.env.ImageVersion === '20261129.29.1' &&
    !process.env.NODE_OPTIONS && !process.env.NODE_PATH)) throw Error('HOST');
  for (const [path, hash] of Object.entries(pins)) if (sha(readFileSync(path)) !== hash) throw Error('PIN');
  await import('../tests/rdkit-v2000-optional-fields.test.mjs');
  report.state = 'registered';
} catch (error) {
  report.errorCode = ['HOST', 'PIN'].includes(error?.message) ? error.message : 'CHECK_FAILED';
  process.exitCode = 1;
}
process.on('exit', code => {
  if (report.state === 'registered') report.state = code === 0 ? 'passed' : 'failed';
  console.log('NATIVE_V2000_RESULT=' + JSON.stringify(report));
});
