import { writeFile } from 'node:fs/promises';
import { CampaignController, inspectCampaign } from '../packages/chains/src/chain-campaign-controller.ts';
const progress = [];
let cancelled = false;
const controller = new CampaignController(undefined, () => {
  const row = controller.state.progress;
  if (row && !cancelled && row.id === 'triangle') { cancelled = true; controller.cancel(); }
});
await controller.run();
const partial = inspectCampaign(controller.state.evidence);
await controller.resume();
const final = inspectCampaign(controller.state.evidence), project = await controller.export();
const imported = new CampaignController(); await imported.reopen(project);
if (!imported.state.imported || imported.state.canResume) throw new Error('Imported authority mismatch');
const summarize = view => ({ denominator: view.denominator, manifestSHA256: view.manifestSHA256, method: view.method,
  methodBundleSHA256: view.methodBundleSHA256, counts: view.counts,
  rows: view.rows.map(row => ({ id: row.id, status: row.status, duplicateOf: row.duplicateOf,
    inputSHA256: row.inputSHA256, definitionSHA256: row.definitionSHA256,
    artifacts: row.steps.map(step => step.artifactSHA256) })) });
const summary = { partial: summarize(partial), final: summarize(final), imported: { untrusted: imported.state.imported, canResume: imported.state.canResume } };
await writeFile(new URL('../docs/verification/campaign-controller-summary.json', import.meta.url), JSON.stringify(summary, null, 2) + '\n');
await writeFile(new URL('../docs/verification/campaign-controller-project.json', import.meta.url), project + '\n');
console.log(JSON.stringify({ denominator: final.denominator, counts: final.counts, imported: summary.imported }));
