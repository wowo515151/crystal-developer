export const study = body => 'import type { StudyContext } from "@crystal/sdk";\nexport default async function main(ctx: StudyContext): Promise<void> {\n' + body + '\n}\n';
export const shortStudy = study('await Promise.resolve();');
export const recoveryStudy = study('await ctx.output.json({ name: "recovery.json", value: { recovered: true } });');
export const replacementOld = study('await ctx.view.table({ id: "view:old", data: { rows: [{ marker: "old" }] } });\nawait new Promise<void>(() => {});');
export const replacementNew = study('await ctx.view.table({ id: "view:new", data: { rows: [{ marker: "new" }] } });');
export const defaultBoundaryBudget = { compileTimeMs: 5000, wallTimeMs: 5000 };
const stressTypes = 'type Build<N extends number, T extends unknown[] = []> = T["length"] extends N ? T : Build<N, [...T, unknown]>;\n' +
  Array.from({ length: 400 }, (_, index) => 'type Stress' + index + ' = Build<' + (999 - index) + '>;').join('\n');
export const boundaryCases = [
  { name: 'busy-loop', source: study('while (true) {}'), budget: { wallTimeMs: 300 }, state: 'timed_out', code: 'TIMED_OUT' },
  { name: 'endless-promise-jobs', source: study('while (true) await Promise.resolve();'), budget: { wallTimeMs: 400 }, state: 'timed_out', code: 'TIMED_OUT' },
  { name: 'never-settled-promise', source: study('await new Promise<void>(() => {});'), budget: { wallTimeMs: 300 }, state: 'timed_out', code: 'TIMED_OUT' },
  { name: 'recursive-stack-overflow', source: study('function recurse(): number { return recurse() + 1; } recurse();'), budget: { guestStackBytes: 65536 }, state: 'failed', code: 'RUNTIME_ERROR' },
  { name: 'heap-growth', source: study('const bytes = new Uint8Array(16 * 1024 * 1024); bytes.fill(7);'), budget: { guestHeapBytes: 2097152 }, state: 'failed', code: 'RUNTIME_ERROR', memoryHint: true },
  { name: 'huge-array', source: study('const values: number[] = []; while (true) values.push(values.length);'), budget: { guestHeapBytes: 2097152, wallTimeMs: 1000 }, state: 'failed', code: 'RUNTIME_ERROR', memoryHint: true },
  { name: 'huge-string', source: study('let value = "x"; for (let index = 0; index < 40; index++) value += value; await ctx.output.json({ name: "never.json", value });'), budget: { guestHeapBytes: 2097152 }, state: 'failed', code: 'RUNTIME_ERROR', runtimeMessage: 'string too long' },
  { name: 'output-flood', source: study('for (let index = 0; index < 32; index++) await ctx.output.json({ name: "flood-" + index, value: "x".repeat(2048) });'), budget: { artifactBytes: 4096 }, state: 'failed', bridgeCode: 'RESOURCE_LIMIT', partial: true },
  { name: 'log-event-flood', source: study('for (let index = 0; index < 8; index++) await ctx.log({ level: "info", message: "event " + index });'), budget: { logEvents: 3 }, state: 'failed', bridgeCode: 'RESOURCE_LIMIT', logs: 3 },
  { name: 'log-byte-flood', source: study('for (let index = 0; index < 8; index++) await ctx.log({ level: "info", message: "x".repeat(100) });'), budget: { logBytes: 200 }, state: 'failed', bridgeCode: 'RESOURCE_LIMIT', logs: 1 },
  { name: 'ordinary-rpc-byte-limit', source: study('await ctx.log({ level: "info", message: "x".repeat(2000) });'), budget: { rpcBytes: 512 }, state: 'failed', bridgeCode: 'RESOURCE_LIMIT', logs: 0 },
  { name: 'pending-call-limit', source: study('await Promise.all(Array.from({ length: 8 }, (_, index) => ctx.output.json({ name: "pending-" + index, value: index })));'), budget: { pendingCalls: 2 }, state: 'failed', bridgeCode: 'RESOURCE_LIMIT', maxPending: 2 },
  { name: 'cyclic-wire-data', source: study('const value: any = {}; value.self = value; await ctx.output.json({ name: "cycle.json", value });'), state: 'failed', bridgeCode: 'SERIALIZATION_INVALID' },
  { name: 'accessor-wire-data', source: study('const value: any = {}; Object.defineProperty(value, "secret", { enumerable: true, get() { throw new Error("accessor was executed"); } }); await ctx.output.json({ name: "accessor.json", value });'), state: 'failed', bridgeCode: 'SERIALIZATION_INVALID' },
  { name: 'unawaited-operation', source: study('void ctx.output.json({ name: "unawaited.json", value: 42 });'), state: 'failed', code: 'UNAWAITED_OPERATION' },
  { name: 'recovered-capability-failure', source: study('try { await ctx.catalog.open("catalog:not-installed"); } catch (error) { if ((error as { code?: string }).code !== "DEPENDENCY_UNAVAILABLE") throw error; }\nawait ctx.output.json({ name: "recovered-native.json", value: true });'), state: 'succeeded', bridgeCode: 'DEPENDENCY_UNAVAILABLE' },
  { name: 'compiler-type-bomb', source: stressTypes + '\n' + study('await ctx.output.json({ name: "must-not-commit.json", value: "compiler bomb reached VM" });'), budget: { compileTimeMs: 1500 }, state: 'timed_out', code: 'TIMED_OUT', compilerOnly: true },
];
