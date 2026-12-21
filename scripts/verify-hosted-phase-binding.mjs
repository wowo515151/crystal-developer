// Static, bounded check for the maintained fixed-phase workflow form.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

export function verifyPhaseBinding(driver, workflow, prefix, runner) {
  assert.match(prefix, /^[A-Z][A-Z0-9_]{1,40}$/);
  assert.match(runner, /^scripts\/[a-z0-9-]+\.mjs$/);
  assert.ok(driver.length <= 65536 && workflow.length <= 65536);
  const declaration = [...driver.matchAll(/const phases = Object\.freeze\(\[([^\]]+)\]\);/g)];
  assert.equal(declaration.length, 1, 'fixed phase declaration');
  const phases = [...declaration[0][1].matchAll(/'([A-Z][A-Z0-9_]{1,40})'/g)].map(m => m[1]);
  assert.ok(phases.length > 0 && phases.length <= 16 && phases[0] === 'BOOTSTRAP');
  assert.equal(new Set(phases).size, phases.length);
  assert.equal(declaration[0][1], phases.map(p => "'" + p + "'").join(', '));
  const initial = driver.indexOf("let phase = 'BOOTSTRAP'");
  const firstImport = driver.indexOf('await import(');
  assert.ok(initial >= 0 && firstImport > initial, 'bootstrap must precede fixture imports');
  const assignments = [...driver.matchAll(/\bphase = '([A-Z][A-Z0-9_]*)'/g)].map(m => m[1]);
  assert.deepEqual([...new Set(assignments)], phases, 'phase assignments');
  assert.ok(driver.includes("phases.includes(phase) ? phase : 'BOOTSTRAP'") &&
    driver.includes("'" + prefix + "_PHASE_'"), 'bounded driver output');
  const cases = [...workflow.matchAll(/\b([A-Z][A-Z0-9_]*_PHASE_[A-Z0-9_]+_FAILED)(?=\||\))/g)].map(m => m[1]);
  assert.deepEqual(cases, phases.map(p => prefix + '_PHASE_' + p + '_FAILED'), 'workflow phase allowlist');
  assert.ok(workflow.includes('node --experimental-strip-types ' + runner), 'fixed runner');
  assert.ok(workflow.includes("printf 'phase=%s\\n' \"$result\" >> \"$GITHUB_OUTPUT\"") &&
    workflow.includes('phase: ${{ steps.exercise.outputs.phase }}') &&
    workflow.includes('name: R1 phase ${{ needs.study.outputs.phase }}') &&
    workflow.includes("needs.study.result == 'failure'"), 'failure metadata binding');
  assert.ok(workflow.includes('identities: ${{ steps.exercise.outputs.identities }}') &&
    workflow.includes('name: Authored R1 identities ${{ needs.study.outputs.identities }}') &&
    workflow.includes("printf 'identities=%s,%s,%s\\n'"), 'success identity binding');
  return { phases: phases.length, bootstrapFirst: true, fixedFailureMetadata: true, requiredSuccessIdentity: true };
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  assert.equal(process.argv.length, 2);
  const driver = readFileSync('scripts/check-authored-r1-study.mjs', 'utf8');
  const workflow = readFileSync('.github/workflows/authored-r1-study.yml', 'utf8');
  const proof = verifyPhaseBinding(driver, workflow, 'AUTHORED_R1', 'scripts/check-authored-r1-study.mjs');
  // A missing phase, bootstrap observer or success binding must fail closed.
  for (const [d, w] of [
    [driver.replace("let phase = 'BOOTSTRAP'", "let phase = 'FIXTURE'"), workflow],
    [driver, workflow.replace('AUTHORED_R1_PHASE_FIXTURE_FAILED', 'AUTHORED_R1_PHASE_OTHER_FAILED')],
    [driver, workflow.replace('steps.exercise.outputs.identities', 'steps.exercise.outputs.other')],
  ]) assert.throws(() => verifyPhaseBinding(d, w, 'AUTHORED_R1', 'scripts/check-authored-r1-study.mjs'));
  console.log(JSON.stringify(proof));
}
