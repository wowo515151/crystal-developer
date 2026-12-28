import { dispatchResearchCampaignCustodyAgent } from '../../../packages/sdk/src/research-campaign-custody-agent.mjs';

const maxBytes = 2 * 1024 * 1024;
const chunks = [];
let bytes = 0, failed = false;
process.stdin.on('data', chunk => {
  if (failed) return;
  bytes += chunk.byteLength;
  if (bytes > maxBytes) { failed = true; process.stdout.write(JSON.stringify({ protocolVersion: 1, ok: false,
    error: { code: 'RESOURCE_LIMIT', message: 'Research campaign custody unavailable.', diagnostics: [] } }) + '\n'); process.exitCode = 1; return; }
  chunks.push(chunk);
});
process.stdin.on('end', async () => {
  if (failed) return;
  const text = Buffer.concat(chunks, bytes).toString('utf8');
  const output = await dispatchResearchCampaignCustodyAgent(text);
  process.stdout.write(output + '\n');
});
