import { exerciseGeneratedDiscoveryRestore } from '../tests/generated-discovery-restore-exercise.mjs';

const phases = new Set(['FIXTURE', 'CAMPAIGN', 'SAVE_EXPORT', 'INSPECT', 'AGENT', 'RESTORE', 'REJECT']);
let phase = 'BOOTSTRAP';
try {
  await exerciseGeneratedDiscoveryRestore(value => {
    if (!phases.has(value)) throw Error('Unknown phase');
    phase = value;
  });
  console.log('RESTORE_EXERCISE_PASSED');
} catch {
  console.log('RESTORE_PHASE_' + phase + '_FAILED');
  process.exitCode = 1;
}
