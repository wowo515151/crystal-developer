import { dispatchMolecularCompatibilityAgent } from '../../../packages/sdk/src/molecular-compatibility-agent.mjs';

const controller = new AbortController();
const deadline = setTimeout(() => { controller.abort(); process.stdin.destroy(); }, 15000);
try {
  if (process.argv.length !== 3 || process.argv[2] !== 'inspect') throw Object.assign(Error(), { code: 'VALIDATION_FAILED' });
  const chunks = []; let bytes = 0;
  for await (const chunk of process.stdin) {
    bytes += chunk.length;
    if (bytes > 530000) throw Object.assign(Error(), { code: 'RESOURCE_LIMIT' });
    chunks.push(chunk);
  }
  if (!bytes || controller.signal.aborted) throw Object.assign(Error(), { code: 'CANCELLED' });
  const output = await dispatchMolecularCompatibilityAgent(Buffer.concat(chunks).toString('utf8'), controller.signal);
  if (Buffer.byteLength(output) > 530000) throw Object.assign(Error(), { code: 'RESOURCE_LIMIT' });
  process.stdout.write(output + '\n');
} catch (error) {
  process.stderr.write('MOLECULAR_COMPATIBILITY_REJECTED ' + (['CANCELLED', 'RESOURCE_LIMIT'].includes(error?.code) ? error.code : 'VALIDATION_FAILED') + '\n');
  process.exitCode = 1;
} finally { clearTimeout(deadline); }
