import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { assertHostedEnvironment } from './acquisition.mjs';
import { assertNoRootExtensions } from './bootstrap-policy.mjs';
import { compileResearch, inspectResearchSource, researchCompilerOptions } from '../packages/compiler/src/research-policy.ts';

const sha = text => createHash('sha256').update(text).digest('hex');
const header = 'import type { StudyContext } from "@crystal/sdk";\n';
const main = body => header + `export default async function main(ctx: StudyContext) {\n${body}\n}\n`;

export const compilerPolicyFixtures = [
  { name: 'valid-inferred-async', source: main('const random: number = ctx.random(); await ctx.output.json({ name: "result", value: random });'), accepted: true },
  { name: 'valid-functions-classes-loops', source: main('class Total { value = 0; add(n: number) { this.value += n; } }\nfunction twice(n: number): number { return n * 2; }\nconst total = new Total(); for (const n of [1, 2, 3]) { if (n > 0) total.add(twice(n)); }\nawait Promise.all([ctx.log({ level: "info", message: String(total.value) })]);'), accepted: true },
  { name: 'valid-renamed-parameter', source: header + 'export default async function main(context: StudyContext): Promise<void> { await context.log({ level: "info", message: "ok" }); }', accepted: true },
  { name: 'valid-destructured-parameter', source: header + 'export default async function main({ random }: StudyContext): Promise<void> { const n: number = random(); }', accepted: true },
  { name: 'valid-sdk-type-query', source: 'type Context = import("@crystal/sdk").StudyContext; export default async function main(ctx: Context) { ctx.random(); }', accepted: true },
  { name: 'valid-local-suppression', source: main('// @ts-expect-error intentional local feedback suppression\nconst n: number = "guest data";\n// @ts-ignore intentional local feedback suppression\nconst m: number = "guest data";\nvoid n; void m;'), accepted: true },
  { name: 'valid-pragma-text-literals', source: main('const literal = "// @ts-nocheck";\nconst template = `${1} // @ts-nocheck ${2}`;\nvoid literal; void template;'), accepted: true },
  { name: 'valid-crlf-unicode', source: main('const label = "🧪"; await ctx.log({ level: "info", message: label });').replaceAll('\n', '\r\n'), accepted: true },
  { name: 'missing-entrypoint', source: 'const answer = 42;', accepted: false, category: 'import-policy' },
  { name: 'nonasync-entrypoint', source: header + 'export default function main(ctx: StudyContext): void {}', accepted: false, category: 'import-policy' },
  { name: 'generator-entrypoint', source: header + 'export default async function* main(ctx: StudyContext) {}', accepted: false, category: 'import-policy' },
  { name: 'default-expression', source: header + 'export default async (ctx: StudyContext) => {};', accepted: false, category: 'import-policy' },
  { name: 'extra-parameter', source: header + 'export default async function main(ctx: StudyContext, other: number) {}', accepted: false, category: 'import-policy' },
  { name: 'wrong-context', source: 'export default async function main(ctx: number): Promise<void> {}', accepted: false, code: 'ENTRY_SIGNATURE' },
  { name: 'any-context', source: 'export default async function main(ctx: any): Promise<void> {}', accepted: false, code: 'ENTRY_SIGNATURE' },
  { name: 'wrong-return', source: main('return 42;'), accepted: false, code: 'ENTRY_SIGNATURE' },
  { name: 'type-error', source: main('const n: number = "wrong";'), accepted: false, category: 'type' },
  { name: 'pending-sdk-operation', source: main('await ctx.materials.search({});'), accepted: false, category: 'type' },
  { name: 'no-dom-node', source: main('fetch("https://invalid.example"); process.exit(0); document.title = "x";'), accepted: false, category: 'type' },
  { name: 'syntax-error', source: main('const = ;'), accepted: false, category: 'syntax' },
  { name: 'runtime-sdk-import', source: 'import { StudyContext } from "@crystal/sdk"; export default async function main(ctx: StudyContext) {}', accepted: false, category: 'import-policy' },
  { name: 'specifier-only-type-import', source: 'import { type StudyContext } from "@crystal/sdk"; export default async function main(ctx: StudyContext) {}', accepted: false, category: 'import-policy' },
  { name: 'foreign-type-import', source: 'import type { Context } from "https://invalid.example/sdk"; export default async function main(ctx: Context) {}', accepted: false, category: 'import-policy' },
  { name: 'foreign-type-query', source: main('type X = import("unavailable-package").X;'), accepted: false, category: 'import-policy' },
  { name: 'import-equals', source: 'import type SDK = require("@crystal/sdk"); export default async function main(ctx: SDK.StudyContext) {}', accepted: false, category: 'import-policy' },
  { name: 'reexport', source: main('') + 'export type { StudyContext } from "@crystal/sdk";', accepted: false, category: 'import-policy' },
  { name: 'dynamic-import', source: main('// @ts-ignore suppression cannot grant import authority\nawait import("unavailable-package");'), accepted: false, category: 'import-policy' },
  { name: 'require', source: main('declareRequire();\nfunction declareRequire() { const require = (id: string) => id; require("x"); }'), accepted: false, category: 'import-policy' },
  { name: 'wrapped-require', source: main('const require = (id: string) => id; (require as any)("x");'), accepted: false, category: 'import-policy' },
  { name: 'import-meta', source: main('const meta = import.meta; void meta;'), accepted: false, category: 'import-policy' },
  { name: 'reference-override', source: '/// <reference lib="dom" />\n' + main(''), accepted: false, code: 'REFERENCE_POLICY' },
  { name: 'reference-path', source: '/// <reference path="other.ts" />\n' + main(''), accepted: false, code: 'REFERENCE_POLICY' },
  { name: 'no-default-lib', source: '/// <reference no-default-lib="true" />\n' + main(''), accepted: false, code: 'REFERENCE_POLICY' },
  { name: 'nocheck', source: '// @ts-nocheck\n' + main('const n: number = "wrong";'), accepted: false, code: 'CHECKING_POLICY' },
  { name: 'decorator', source: main('function decorate(value: Function) {}\n@decorate class Example {}'), accepted: false, code: 'LANGUAGE_POLICY' },
  { name: 'tsx', source: main('const view = <div />;'), accepted: false, category: 'syntax' },
  { name: 'source-byte-limit', source: main('const large = "' + '🧪'.repeat(66000) + '";'), accepted: false, code: 'SOURCE_LIMIT' },
  { name: 'source-character-limit', source: ' '.repeat(262145), accepted: false, code: 'SOURCE_LIMIT' },
  { name: 'invalid-unicode', source: main('const invalid = "\ud800";'), accepted: false, code: 'SOURCE_LIMIT' },
];

export async function loadCompilerPolicyInputs() {
  assertHostedEnvironment(); assertNoRootExtensions(process.cwd());
  const { default: ts } = await import('typescript');
  assert.equal(ts.version, '5.9.3');
  const libraryRoot = path.dirname(ts.getDefaultLibFilePath({ target: ts.ScriptTarget.ES2022 }));
  const libraries = new Map();
  const collect = name => {
    if (libraries.has(name)) return;
    assert.match(name, /^lib\.[a-z0-9.]+\.d\.ts$/);
    assert.ok(!name.includes('dom') && !name.includes('webworker') && !name.includes('.full.'));
    const text = readFileSync(path.join(libraryRoot, name), 'utf8'); libraries.set(name, text);
    const parsed = ts.createSourceFile(name, text, ts.ScriptTarget.ES2022, true, ts.ScriptKind.TS);
    for (const reference of parsed.libReferenceDirectives) collect('lib.' + reference.fileName + '.d.ts');
    assert.equal(parsed.referencedFiles.length, 0); assert.equal(parsed.typeReferenceDirectives.length, 0);
  };
  collect('lib.es2022.d.ts');
  return { ts, libraries, sdkDeclarations: readFileSync('packages/sdk/generated/crystal.d.ts', 'utf8') };
}

function checkPolicyImplementationTypes(ts) {
  const filename = path.resolve('packages/compiler/src/research-policy.ts');
  const program = ts.createProgram([filename], { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.NodeNext,
    moduleResolution: ts.ModuleResolutionKind.NodeNext, strict: true, noEmit: true, skipLibCheck: false,
    lib: ['lib.es2022.d.ts'], types: [] });
  const diagnostics = ts.getPreEmitDiagnostics(program);
  assert.deepEqual(diagnostics.map(d => ts.flattenDiagnosticMessageText(d.messageText, '\n')), [], 'shared policy failed strict semantic type checking');
}

export async function runCompilerPolicyChecks(onFixture = () => {}) {
  const inputs = await loadCompilerPolicyInputs(), { ts } = inputs;
  checkPolicyImplementationTypes(ts);
  const options = researchCompilerOptions(ts);
  assert.equal(options.target, ts.ScriptTarget.ES2022); assert.equal(options.module, ts.ModuleKind.ESNext);
  assert.equal(options.strict, true); assert.equal(options.noEmitOnError, true); assert.equal(options.sourceMap, true);
  assert.equal(options.newLine, ts.NewLineKind.LineFeed); assert.deepEqual(options.lib, ['lib.es2022.d.ts']);
  assert.deepEqual(options.types, []); assert.deepEqual(options.typeRoots, []);
  const observed = [];
  for (const [index, fixture] of compilerPolicyFixtures.entries()) {
    const snapshot = { documentId: 'document:compiler-policy', revision: index, hash: sha(fixture.source), source: fixture.source };
    const result = compileResearch(ts, { ...inputs, snapshot });
    const observation = { name: fixture.name, expectedAccepted: fixture.accepted, accepted: result.accepted,
      revision: result.revision, sourceHash: result.hash,
      diagnostics: result.diagnostics.slice(0, 8).map(d => ({ category: d.category, code: d.code, severity: d.severity,
        message: d.message.slice(0, 512), fileName: d.fileName, start: d.start, end: d.end })),
      emitted: result.emitted ? { javascriptHash: sha(result.emitted.javascript), sourceMapHash: sha(result.emitted.sourceMap),
        javascriptBytes: Buffer.byteLength(result.emitted.javascript), sourceMapBytes: Buffer.byteLength(result.emitted.sourceMap) } : null };
    observed.push(observation); onFixture(observation);
    assert.equal(result.accepted, fixture.accepted, fixture.name + ': ' + JSON.stringify(observation));
    assert.equal(result.hash, snapshot.hash); assert.equal(result.revision, snapshot.revision); assert.equal(result.documentId, snapshot.documentId);
    for (const diagnostic of result.diagnostics) {
      assert.equal(diagnostic.hash, snapshot.hash); assert.equal(diagnostic.revision, snapshot.revision);
      if (diagnostic.fileName === 'research.ts' && diagnostic.start) {
        assert.ok(diagnostic.start.offset >= 0 && diagnostic.start.offset <= snapshot.source.length);
        assert.ok(diagnostic.start.line >= 1 && diagnostic.start.column >= 1);
      }
    }
    if (fixture.code) assert.ok(result.diagnostics.some(d => d.code === fixture.code), fixture.name + ': expected code ' + fixture.code);
    if (fixture.category) assert.ok(result.diagnostics.some(d => d.category === fixture.category), fixture.name + ': expected category ' + fixture.category);
    if (fixture.accepted) {
      assert.ok(result.emitted && !result.emitted.javascript.includes('\r'));
      const map = JSON.parse(result.emitted.sourceMap);
      assert.deepEqual(map.sourcesContent, [snapshot.source], fixture.name + ': source map did not retain exact checked snapshot');
      assert.ok(!result.emitted.javascript.includes('crystal_entry_check'), 'signature helper entered user emission');
    } else assert.equal(result.emitted, undefined, fixture.name + ': errors emitted code');
  }
  // Resource rejection must happen before parsing the rejected source, not after compiler work.
  let parsedOversize = false;
  const proxy = new Proxy(ts, { get(target, key) {
    if (key === 'createSourceFile') return (name, text, ...args) => { if (text.length > 262144) parsedOversize = true; return target.createSourceFile(name, text, ...args); };
    return Reflect.get(target, key);
  } });
  const oversized = 'x'.repeat(262145);
  inspectResearchSource(proxy, { documentId: 'document:quota', revision: 0, hash: sha(oversized), source: oversized });
  assert.equal(parsedOversize, false);
  assert.throws(() => compileResearch(ts, { ...inputs, libraries: new Map([...inputs.libraries, ['lib.dom.d.ts', '']]),
    snapshot: { documentId: 'document:lib', revision: 0, hash: sha(main('')), source: main('') } }), /Unsupported compiler library/);
  return { compilerVersion: ts.version, libraryCount: inputs.libraries.size, fixtures: observed,
    checks: ['shared policy strict semantic type check', 'full virtual-program positive and negative corpus',
      'source revision/hash preserved in diagnostics and results', 'exact checked source map content and LF ES module emission',
      'no code emitted on policy/syntax/type failure', 'packaged ES2022 libs only; DOM library rejected',
      'oversized source rejected before parsing', 'emitted code never executed'] };
}

async function mainProbe() {
  const report = { schema: 1, task: 'CD-011', kind: 'compiler-policy', state: 'running',
    sourceRepository: process.env.GITHUB_REPOSITORY, sourceCommit: process.env.GITHUB_SHA, sourceRef: process.env.GITHUB_REF,
    workflowRunId: process.env.GITHUB_RUN_ID, workflowRunAttempt: process.env.GITHUB_RUN_ATTEMPT,
    startedAt: new Date().toISOString(), checks: [], fixtures: [],
    limitations: ['Compiler policy is not guest isolation or host capability authorization.',
      'This probe emits inert text only; Monaco/standalone browser adapter parity and guest execution have separate tasks.'] };
  const save = () => {
    const source = JSON.stringify(report, null, 2) + '\n'; assert.ok(Buffer.byteLength(source) <= 1024 * 1024);
    mkdirSync('compiler-policy-evidence', { recursive: true }); writeFileSync('compiler-policy-evidence/report.json', source);
  };
  try {
    assertHostedEnvironment(); assertNoRootExtensions(process.cwd()); save();
    const results = await runCompilerPolicyChecks(observation => { report.fixtures.push(observation); save(); });
    Object.assign(report, results, { state: 'succeeded' });
  } catch (error) {
    report.state = 'failed'; report.failure = { message: String(error.message).slice(0, 8192), stack: String(error.stack).slice(0, 16384) };
    console.error(error); process.exitCode = 1;
  }
  report.finishedAt = new Date().toISOString(); save();
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) await mainProbe();
