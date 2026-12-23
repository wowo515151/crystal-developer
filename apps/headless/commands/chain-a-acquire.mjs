import { validateDataCids, acquireSelectedChainACohort } from '../../../packages/chains/src/chain-a-data.ts';
import { runDeclaredChainA } from '../../../packages/chains/src/chain-a-service.ts';
import { inspectJson } from '../../../packages/contracts/src/json.ts';

// Trusted, explicit operator command. Never exposed as an SDK or agent capability.
const check = (condition, code = 'VALIDATION_FAILED') => {
  if (!condition) throw Object.assign(new Error(code), { code });
};
const controller = new AbortController();
const deadline = setTimeout(() => { controller.abort(); process.stdin.destroy(); }, 60000);
try {
  check(process.argv.length === 2);
  let size = 0; const chunks = [];
  for await (const chunk of process.stdin) {
    size += chunk.length; check(size <= 1024, 'RESOURCE_LIMIT'); chunks.push(chunk);
  }
  const request = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(Buffer.concat(chunks)));
  inspectJson(request, { maxBytes: 1024, maxDepth: 3, maxNodes: 24 });
  check(request && Object.keys(request).length === 2 && Object.hasOwn(request, 'cids') && Object.hasOwn(request, 'selectedCID'));
  const cids = validateDataCids(request.cids);
  check(typeof request.selectedCID === 'string' && cids.includes(request.selectedCID));
  check(!controller.signal.aborted, 'CANCELLED');
  const capture = await acquireSelectedChainACohort(cids, controller.signal);
  check(!controller.signal.aborted, 'CANCELLED');
  const result = await runDeclaredChainA({ capture, selectedCID: request.selectedCID }, controller.signal);
  const output = JSON.stringify(result);
  check(Buffer.byteLength(output) <= 2400000, 'RESOURCE_LIMIT');
  process.stdout.write(output + '\n');
} catch (error) {
  const codes = ['CANCELLED','RESOURCE_LIMIT','VALIDATION_FAILED','DEPENDENCY_UNAVAILABLE'];
  process.stderr.write('CHAIN_A_ACQUIRE_REJECTED ' + (controller.signal.aborted ? 'CANCELLED' : codes.includes(error?.code) ? error.code : 'VALIDATION_FAILED') + '\n');
  process.exitCode = 1;
} finally { clearTimeout(deadline); }
