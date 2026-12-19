import { access, mkdir, writeFile } from 'node:fs/promises';
import { fileURLToPath, pathToFileURL } from 'node:url';
import path from 'node:path';
import { acquireSelectedChainACohort } from '../packages/chains/src/chain-a-acquisition.ts';
import { validateChainACids } from '../packages/chains/src/chain-a-study.ts';

// Explicit acquisition only. The host cannot select a URL or public output path.
const directory = fileURLToPath(new URL('../../.runtime/chain-a-captures/', import.meta.url));
async function main(args) {
  if (args.length !== 5 || args[0] !== '--acquire' || args[1] !== '--cids' || args[3] !== '--name' ||
      !/^[a-z][a-z0-9-]{0,47}$/.test(args[4]))
    throw new TypeError('Expected --acquire --cids 962,241 --name private-label');
  const cids = validateChainACids(args[2].split(','));
  const output = path.join(directory, args[4] + '.json');
  try { await access(output); throw new Error('Capture name already exists.'); }
  catch (error) { if (error.code !== 'ENOENT') throw error; }
  const controller = new AbortController();
  const abort = () => controller.abort();
  process.once('SIGINT', abort);
  try {
    const capture = await acquireSelectedChainACohort(cids, controller.signal);
    await mkdir(directory, { recursive: true, mode: 0o700 });
    await writeFile(output, JSON.stringify(capture), { flag: 'wx', mode: 0o600 });
    console.log('Private capture retained for ' + capture.cids.length + ' requested CIDs. Review source rights before reuse.');
  } finally { process.removeListener('SIGINT', abort); }
}
if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) {
  try { await main(process.argv.slice(2)); }
  catch (error) { console.error(error.message); process.exitCode = 1; }
}
