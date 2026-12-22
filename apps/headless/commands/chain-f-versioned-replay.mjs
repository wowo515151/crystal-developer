// Fixed synthetic study command. Standard input is portable data only.
import { ChainFService } from '../../../packages/chains/src/chain-f.ts';
import { createBoundChainFReplayClient } from '../../../packages/chains/src/chain-f-service.ts';
import { localCatalogue } from '../../../scripts/serve-chain-f.mjs';
import { prepareChainFReplay, runChainFReplay } from '../../web/chain-f/replay.mjs';

const limit = 1048576;
function check(value, code) { if (!value) throw Object.assign(Error(code), { code }); }
let fetchAttempts = 0;
globalThis.fetch = async () => { fetchAttempts++; throw Object.assign(Error('FETCH_DENIED'), { code: 'FETCH_DENIED' }); };
const deadline = setTimeout(() => {
  process.stderr.write('CHAIN_F_REPLAY_REJECTED DEADLINE\n'); process.exit(1);
}, 60000);
try {
  const [operation, ...rest] = process.argv.slice(2);
  check(['inspect', 'recalculate'].includes(operation) && !rest.length, 'USAGE');
  const chunks = []; let size = 0;
  for await (const chunk of process.stdin) {
    size += chunk.length; check(size <= limit, 'PROJECT_BYTE_LIMIT'); chunks.push(chunk);
  }
  check(size > 0, 'PROJECT_REQUIRED');
  const project = new TextDecoder('utf-8', { fatal: true }).decode(Buffer.concat(chunks));
  const client = createBoundChainFReplayClient(new ChainFService(await localCatalogue()));
  const preview = await prepareChainFReplay(client, project);
  const result = operation === 'inspect' ? { preview } : await runChainFReplay(client, project, preview);
  const output = JSON.stringify({ ...result, fetchPolicy: 'deny-all-fetch', fetchAttempts });
  check(Buffer.byteLength(output, 'utf8') <= 3 * limit, 'RESPONSE_BYTE_LIMIT');
  process.stdout.write(output + '\n');
} catch (error) {
  process.stderr.write('CHAIN_F_REPLAY_REJECTED ' + String(error?.code ?? 'VALIDATION_FAILED').slice(0, 80) + '\n');
  process.exitCode = 1;
} finally { clearTimeout(deadline); }
