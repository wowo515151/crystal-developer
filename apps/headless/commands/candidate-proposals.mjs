import { workbenchBuildIdentity } from '../../web/owned-workbench/assets.mjs';
import { runDeclaredCandidateProposal, runDeclaredCandidateScreen, runDeclaredCandidateTerminal } from '../../../packages/chains/src/candidate-proposal-service.ts';
import { dispatchCandidateAgent } from '../../../packages/sdk/src/candidate-proposal-agent.mjs';
import { inspectCandidateTerminalEvidence, inspectCandidateTerminalResearchPackage } from '../src/candidate-terminal-project.ts';

const allowed = new Set(['CANCELLED','VALIDATION_FAILED','RESOURCE_LIMIT','PROTOTYPE_NOT_ADMITTED','REFERENCE_NOT_ADMITTED',
  'INTEGRITY_MISMATCH','UNSUPPORTED','DEPENDENCY_UNAVAILABLE','SERIALIZATION_INVALID','OPERATOR_FAILED','INVALID_REQUEST']);
function check(value, code) { if (!value) throw Object.assign(Error(code), { code }); }
async function readInput(maxBytes) {
  const chunks = []; let bytes = 0;
  for await (const chunk of process.stdin) {
    bytes += chunk.length; check(bytes <= maxBytes, 'RESOURCE_LIMIT'); chunks.push(chunk);
  }
  check(bytes > 0, 'INVALID_REQUEST');
  return JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(Buffer.concat(chunks)));
}
let fetchAttempts = 0;
globalThis.fetch = async () => { fetchAttempts++; throw Object.assign(Error('FETCH_DENIED'), { code: 'INVALID_REQUEST' }); };
const controller = new AbortController();
const deadline = setTimeout(() => { controller.abort(); process.stdin.destroy(); }, 15000);
try {
  const args = process.argv.slice(2);
  check(args.length === 1 && ['generate','screen','terminal','terminal-inspect','terminal-inspect-package','agent'].includes(args[0]), 'INVALID_REQUEST');
  const input = await readInput(['terminal-inspect-package','agent'].includes(args[0]) ? 4200000 : args[0] === 'terminal-inspect' ? 600000 : 4096);
  const result = args[0] === 'agent' ? JSON.parse(await dispatchCandidateAgent(JSON.stringify(input), controller.signal))
    : args[0] === 'terminal-inspect-package' ? await inspectCandidateTerminalResearchPackage(input)
    : args[0] === 'terminal-inspect' ? await inspectCandidateTerminalEvidence(input)
    : await (args[0] === 'terminal' ? runDeclaredCandidateTerminal : args[0] === 'screen' ? runDeclaredCandidateScreen : runDeclaredCandidateProposal)(input, controller.signal);
  check(!controller.signal.aborted, 'CANCELLED');
  const output = JSON.stringify({ build: workbenchBuildIdentity, mode: args[0],
    trust: ['terminal-inspect','terminal-inspect-package'].includes(args[0]) || args[0] === 'agent' &&
      ['candidates.terminal.inspect','candidates.terminal.inspect-package'].includes(input?.method)
      ? 'caller-supplied-untrusted' : 'native-produced', result, fetchPolicy: 'deny-all-fetch', fetchAttempts });
  check(Buffer.byteLength(output) <= 1048576, 'RESOURCE_LIMIT');
  process.stdout.write(output + '\n');
} catch (error) {
  process.stderr.write('CANDIDATE_COMMAND_REJECTED ' + (allowed.has(error?.code) ? error.code : 'VALIDATION_FAILED') + '\n');
  process.exitCode = 1;
} finally { clearTimeout(deadline); }
