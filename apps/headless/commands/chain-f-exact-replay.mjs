// Fixed native command transport. Standard input is bounded data, never code.
import { createExactChainFHost } from '../../../scripts/chain-f-exact-host.mjs';

const limit = 4194304;
const deadline = setTimeout(() => { process.stderr.write('CHAIN_F_EXACT_REJECTED DEADLINE\n'); process.exit(1); }, 60000);
let fetchAttempts = 0;
globalThis.fetch = async () => { fetchAttempts++; throw Object.assign(Error('FETCH_DENIED'), { code: 'FETCH_DENIED' }); };
try {
  if (process.argv.length !== 2) throw Object.assign(Error(), { code: 'USAGE' });
  const chunks = []; let size = 0;
  for await (const chunk of process.stdin) {
    size += chunk.length;
    if (size > limit) throw Object.assign(Error(), { code: 'COMMAND_LIMIT' });
    chunks.push(chunk);
  }
  const command = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(Buffer.concat(chunks)));
  const host = await createExactChainFHost();
  const result = await host.dispatch(command);
  const output = JSON.stringify({ result, fetchAttempts });
  if (Buffer.byteLength(output) > 6291456) throw Object.assign(Error(), { code: 'RESPONSE_LIMIT' });
  process.stdout.write(output + '\n');
} catch (error) {
  const allowed = ['USAGE','COMMAND_LIMIT','RESPONSE_LIMIT','COMMAND_INVALID','CAPSULE_INVALID','CAPSULE_DIGEST','CAPSULE_LIMIT',
    'VERSION_UNAVAILABLE','PREVIEW_CHANGED','STUDY_UNAVAILABLE','RUNTIME_GRAPH_NOT_OBSERVED','RUNTIME_SOURCE_CHANGED','VERSION_CHANGED_DURING_RUN'];
  process.stderr.write('CHAIN_F_EXACT_REJECTED ' + (allowed.includes(error?.code) ? error.code : 'VALIDATION_FAILED') + '\n');
  process.exitCode = 1;
} finally { clearTimeout(deadline); }
