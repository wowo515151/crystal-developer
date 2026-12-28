import { readFileSync } from 'node:fs';
import { dispatchPubChemUsabilityAgent } from '../../../packages/sdk/src/pubchem-usability-agent.mjs';

const controller = new AbortController();
const deadline = setTimeout(() => { controller.abort(); process.stdin.destroy(); }, 5000);
try {
  if (process.argv.length !== 3 || process.argv[2] !== 'choices') throw Object.assign(Error(), { code: 'VALIDATION_FAILED' });
  const catalogueText = readFileSync(new URL('../../../packages/data/src/pubchem-usability-catalogue.json', import.meta.url), 'utf8');
  const chunks = []; let bytes = 0;
  for await (const chunk of process.stdin) {
    bytes += chunk.length;
    if (bytes > 8192) throw Object.assign(Error(), { code: 'RESOURCE_LIMIT' });
    chunks.push(chunk);
  }
  if (!bytes || controller.signal.aborted) throw Object.assign(Error(), { code: 'CANCELLED' });
  const output = await dispatchPubChemUsabilityAgent(Buffer.concat(chunks).toString('utf8'), catalogueText, controller.signal);
  if (Buffer.byteLength(output) > 65536) throw Object.assign(Error(), { code: 'RESOURCE_LIMIT' });
  process.stdout.write(output + '\n');
} catch (error) {
  process.stderr.write('PUBCHEM_USABILITY_REJECTED ' + (['CANCELLED', 'RESOURCE_LIMIT'].includes(error?.code) ? error.code : 'VALIDATION_FAILED') + '\n');
  process.exitCode = 1;
} finally { clearTimeout(deadline); }
