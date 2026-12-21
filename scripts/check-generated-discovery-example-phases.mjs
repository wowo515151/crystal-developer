import { checkGeneratedDiscoveryExample } from '../tests/generated-discovery-example-checks.mjs';

// Emit only an authored phase identifier. Do not expose exception text or data.
const phases = new Set(['CHOICES','CAMPAIGN','RESUME','OPEN','SAVE_PARTIAL','SAVE_RESUMED','EXPORT',
  'INSPECT','AGENT','ACCOUNTING','DECISIONS','CUSTODY','AGENT_RESULT']);
let phase = 'BOOTSTRAP';
try {
  await checkGeneratedDiscoveryExample(value => {
    if (!phases.has(value)) throw Error('Unknown phase');
    phase = value;
  });
  console.log('EXAMPLE_EXERCISE_PASSED');
} catch {
  console.log('EXAMPLE_PHASE_' + phase + '_FAILED');
  process.exitCode = 1;
}
