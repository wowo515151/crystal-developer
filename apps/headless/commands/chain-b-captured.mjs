import { dispatchCapturedChainBAgent } from '../../../packages/sdk/src/chain-b-agent.mjs';
// One bounded JSON envelope on stdin; no paths, runtime choices or network inputs.
if (process.argv.length !== 2) throw Error('No command arguments are accepted.');
let bytes = 0;
const chunks = [];
for await (const chunk of process.stdin) {
  bytes += chunk.length;
  if (bytes > 1046528) throw Error('Request exceeds the byte limit.');
  chunks.push(chunk);
}
const text = new TextDecoder('utf-8', { fatal: true }).decode(Buffer.concat(chunks));
process.stdout.write(await dispatchCapturedChainBAgent(text));
