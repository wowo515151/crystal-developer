import sdkDeclarations from './sdk.d.ts.txt?raw';
import { RunController, defaultRunBudget } from '../../../packages/runner/src/run-controller.ts';
import { createStandaloneCompilerService } from '../../../packages/compiler/src/standalone-adapter.ts';
import { createR1NativeRun } from '../../headless/src/r1-native.ts';
import { r1Contracts } from '../../headless/src/r1-contracts.ts';
import { createBrowserR1Environment } from '../../headless/src/r1-bootstrap.ts';
import { ArtifactStore, MemoryArtifactBackend } from '../../../packages/artifacts/src/store.ts';

function check(condition: unknown): asserts condition { if (!condition) throw new Error('PROBE_ASSERTION'); }
const sha = async (text: string) => Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text))), b => b.toString(16).padStart(2, '0')).join('');
const source = `import type { StudyContext } from "@crystal/sdk";
export default async function main(ctx: StudyContext): Promise<void> {
  const catalog = await ctx.catalog.open("tutorial-solid-state@1");
  const found = await ctx.materials.search({catalog, properties:[{id:"zt",at:{temperatureK:500},minimum:0.5}],evidencePolicy:"tutorial-records",unknown:"separate",limit:100});
  const summaries: {temperatureK:number;selected:number;unknown:number;pageCount:number}[] = [];
  for (const temperatureK of [500, 600]) {
    const selected = await ctx.properties.select({catalog,subjects:found.matches,properties:[{id:"zt",at:{temperatureK}}],evidencePolicy:"tutorial-records",unknown:"separate",limit:100});
    const page = await ctx.results.page(selected.unknown,{offset:0,limit:100});
    summaries.push({temperatureK,selected:selected.selected.count,unknown:selected.unknown.count,pageCount:page.rows.length});
  }
  await ctx.output.json({name:"coverage-comparison",value:{scope:"synthetic-only",summaries}});
}`;
const loop = `import type { StudyContext } from "@crystal/sdk";
export default async function main(ctx: StudyContext): Promise<void> { while (true) {} }`;

type ProbePhase = 'ENVIRONMENT' | 'SETUP' | 'POSITIVE' | 'STOP' | 'RECOVERY';
let probePhase: ProbePhase = 'ENVIRONMENT';
async function run() {
  probePhase = 'ENVIRONMENT';
  const environment = await createBrowserR1Environment(new URL('/crystal-developer/', location.href).href, new AbortController().signal, { allowLoopbackTestOrigin: true });
  probePhase = 'SETUP';
  const store = new ArtifactStore({ projectId: 'project:browser-r1', backend: new MemoryArtifactBackend(),
    validators: r1Contracts.validators, authorizeSelection: () => true });
  const nativeRuns = new Map<string, ReturnType<typeof createR1NativeRun>>();
  let workers = 0, terminated = 0, loopRunning: (() => void) | undefined;
  const controller = new RunController({
    createCompiler: ctx => createStandaloneCompilerService({ sdkDeclarations, signal: ctx.signal }),
    validate: ctx => { nativeRuns.set(ctx.run.runId, createR1NativeRun({ runId: ctx.run.runId,
      source: ctx.run.source, input: ctx.run.input, budget: ctx.run.budget, store, signal: ctx.signal,
      services: environment.services, emitLog: payload => ctx.emit('log', payload) })); },
    runtimeOptions: ctx => ({
      createWorker: () => {
        const worker = new Worker(new URL('../../headless/src/r1-runtime.worker.ts', import.meta.url), { type: 'module' });
        workers++;
        const terminate = worker.terminate.bind(worker);
        worker.terminate = () => { terminated++; terminate(); };
        return worker;
      },
      brokerFactory: ({ capabilityToken }) => nativeRuns.get(ctx.run.runId)!.createBroker(capabilityToken)
    }),
    finalize: async ctx => ({ artifacts: await nativeRuns.get(ctx.run.runId)!.finish(ctx.terminalState) }),
    onEvent: event => { if (event.runId === 'run:browser-r1-loop' && event.type === 'state' && event.payload.state === 'running') loopRunning?.(); }
  });
  async function submit(runId: string, code: string) {
    return controller.submit({ runId, mode: 'headless', seed: 17, budget: defaultRunBudget,
      source: { documentId: 'document:browser-r1', revision: 1, source: code, hash: await sha(code) }, input: environment.input });
  }
  async function positive(id: string) {
    const result = await (await submit(id, source)).completion;
    check(result.state === 'succeeded' && result.runtime?.stats.disposed && result.runtime.stats.workerTerminated);
    check(result.runtime.bridge?.issued === 7 && result.artifacts.length === 1);
    const selection = await store.select(result.artifacts[0].id);
    const value = store.read(selection, { offset: 0, limit: 1 }).rows[0].value as {
      scope: string; summaries: { temperatureK: number; selected: number; unknown: number; pageCount: number }[]
    };
    check(value.scope === 'synthetic-only' && value.summaries.length === 2);
    for (const [i, expected] of [[500, 2, 0, 0], [600, 0, 2, 2]].entries()) {
      const row = value.summaries[i];
      check(row.temperatureK === expected[0] && row.selected === expected[1] &&
        row.unknown === expected[2] && row.pageCount === expected[3]);
    }
    check(nativeRuns.get(id)!.manifestData().partial === false);
    return sha(JSON.stringify(value));
  }
  try {
    probePhase = 'POSITIVE';
    const first = await positive('run:browser-r1-positive');
    probePhase = 'STOP';
    const running = new Promise<void>(resolve => { loopRunning = resolve; });
    const looping = await submit('run:browser-r1-loop', loop);
    let timer: ReturnType<typeof setTimeout> | undefined;
    try {
      await Promise.race([running, new Promise<never>((_, reject) => { timer = setTimeout(() => reject(new Error('RUN_START_TIMEOUT')), 30000); })]);
    } finally { clearTimeout(timer); }
    await new Promise(resolve => setTimeout(resolve, 50));
    const stopped = await looping.stop();
    check(stopped.state === 'cancelled' && stopped.runtime?.stats.hardStop && stopped.runtime.stats.workerTerminated);
    check(stopped.artifacts.length === 0);
    probePhase = 'RECOVERY';
    check(await positive('run:browser-r1-recovered') === first && terminated === workers);
    return { passed: true, workers, terminated, resultSHA256: first };
  } finally { await controller.dispose(); environment.close(); }
}
async function probe() {
  try { return await run(); }
  catch { return { passed: false, phase: probePhase }; }
}
Object.defineProperty(window, 'sdkR1Probe', { value: Object.freeze({ run: probe }), configurable: false });
