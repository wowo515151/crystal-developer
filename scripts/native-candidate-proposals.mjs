/** Isolated native entry. Run only in the reviewed native host profile. */
import { declaredCandidateChoices, runDeclaredCandidateProposal } from '../packages/sdk/src/candidate-proposals.ts';

const safeCodes = new Set(['CANCELLED','VALIDATION_FAILED','RESOURCE_LIMIT','PROTOTYPE_NOT_ADMITTED','INTEGRITY_MISMATCH','UNSUPPORTED','DEPENDENCY_UNAVAILABLE']);
try {
  if (process.argv.length !== 3) throw Object.assign(Error(), { code: 'VALIDATION_FAILED' });
  const input = process.argv[2];
  if (Buffer.byteLength(input, 'utf8') > 4096) throw Object.assign(Error(), { code: 'VALIDATION_FAILED' });
  const result = input === '--choices' ? await declaredCandidateChoices() : await runDeclaredCandidateProposal(JSON.parse(input));
  process.stdout.write(JSON.stringify(result) + '\n');
} catch (error) {
  process.stderr.write(JSON.stringify({ status: 'failed', code: safeCodes.has(error?.code) ? error.code : 'VALIDATION_FAILED' }) + '\n');
  process.exitCode = 1;
}
