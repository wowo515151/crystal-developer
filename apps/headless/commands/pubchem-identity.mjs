import { inspectPubChemIdentityCapture } from '../../../packages/sdk/src/pubchem-identity.mjs';
import { dispatchPubChemIdentityAgent } from '../../../packages/sdk/src/pubchem-identity-agent.mjs';

const allowed = new Set(['CANCELLED','RESOURCE_LIMIT','SERIALIZATION_INVALID','VALIDATION_FAILED','DEPENDENCY_UNAVAILABLE']);
const check = (value, code) => { if (!value) throw Object.assign(Error(code), { code }); };
const controller = new AbortController();
const deadline = setTimeout(() => { controller.abort(); process.stdin.destroy(); }, 15000);
try {
  const args = process.argv.slice(2);
  check(args.length === 1 && ['inspect','agent'].includes(args[0]), 'VALIDATION_FAILED');
  const chunks = []; let size = 0;
  for await (const chunk of process.stdin) {
    size += chunk.length; check(size <= 530000, 'RESOURCE_LIMIT'); chunks.push(chunk);
  }
  check(size > 0 && !controller.signal.aborted, 'CANCELLED');
  const input = new TextDecoder('utf-8', { fatal: true }).decode(Buffer.concat(chunks));
  const result = args[0] === 'agent' ? JSON.parse(await dispatchPubChemIdentityAgent(input, controller.signal))
    : await inspectPubChemIdentityCapture(JSON.parse(input));
  check(!controller.signal.aborted, 'CANCELLED');
  const output = JSON.stringify(result);
  check(Buffer.byteLength(output) <= 530000, 'RESOURCE_LIMIT');
  process.stdout.write(output + '\n');
} catch (error) {
  process.stderr.write('PUBCHEM_IDENTITY_REJECTED ' + (allowed.has(error?.code) ? error.code : 'VALIDATION_FAILED') + '\n');
  process.exitCode = 1;
} finally { clearTimeout(deadline); }
