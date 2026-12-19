import { writeFile } from 'node:fs/promises';
import { ChainDController, inspectChainD } from '../packages/chains/src/chain-d-controller.ts';
const controller = new ChainDController();
const cases = [];
for (const [name, fixture, sites, cutoff, modes] of [
  ['path','line',['C','B','A'],2,2], ['complete','line',['A','B','C'],2.01,2],
  ['split','line',['A','B','C'],2.01,1], ['disconnected','line',['A','B','C'],1,2], ['coincident','coincident',['A','B'],2,1]
]) {
  await controller.run(fixture, sites, cutoff, modes);
  const view = inspectChainD(controller.state.result);
  cases.push({ name, source: view.source, parameters: view.parameters, mapping: view.mapping, edges: view.edges,
    metrics: view.model?.metrics ?? null, steps: view.steps });
  if (name === 'path' || name === 'complete') {
    const project = await controller.export(), imported = new ChainDController(); await imported.reopen(project);
    if (!imported.state.imported) throw new Error('Expected inert project');
    await writeFile(new URL('../docs/verification/chain-d-controller-' + name + '-project.json', import.meta.url), project + '\n');
  }
}
await writeFile(new URL('../docs/verification/chain-d-controller-summary.json', import.meta.url), JSON.stringify(cases, null, 2) + '\n');
console.log('Captured ' + cases.length + ' declared synthetic cases and verified project readback.');
